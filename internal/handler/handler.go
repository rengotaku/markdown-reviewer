package handler

import (
	"net/http"
	"path/filepath"
	"slices"
	"sync"

	"github.com/gin-gonic/gin"

	"markdown-reviewer/internal/agent"
	"markdown-reviewer/internal/events"
	"markdown-reviewer/internal/files"
	"markdown-reviewer/internal/service"
)

type Handler struct {
	userService *service.UserService
	roots       *files.Roots
	hub         *events.Hub
	// ready gates GET /api/events (see SetWatcherReady). nil means "don't
	// wait" — the historical behavior every existing caller keeps by default.
	ready <-chan struct{}
	// writeLocks serializes WriteFile's read-check(If-Match)-then-write
	// section per resolved path (map[string]*sync.Mutex) so two concurrent
	// PUTs targeting the same file can't both pass the If-Match check before
	// either has written (see lockPath in files.go). Zero value is ready to
	// use — no constructor wiring needed.
	// onAdhocDir, when set, is called after the ad-hoc root is re-pointed so
	// the file watcher can follow it (prev is "" the first time). See
	// SetAdhocDirHook.
	onAdhocDir func(prev, dir string)
	agents     agent.Sender
	writeLocks sync.Map
	// allowedOrigins are extra page origins that may call the API. See
	// SetAllowedOrigins.
	allowedOrigins []string
}

// NewHandler builds a Handler. roots may be nil when the files API is not
// configured (e.g. user-CRUD-only tests); the files endpoints respond with
// 500 in that case. hub may also be nil (e.g. existing tests that don't
// exercise SSE); GET /api/events responds with 500 in that case, same
// pattern as the unconfigured-roots files endpoints.
func NewHandler(userService *service.UserService, roots *files.Roots, hub *events.Hub) *Handler {
	return &Handler{userService: userService, roots: roots, hub: hub, agents: agent.New()}
}

// SetWatcherReady wires a file watcher's readiness signal (events.Watcher's
// Ready()) into the handler. When set, GET /api/events blocks — before
// writing any response headers/bytes — until ready is closed or the request
// is canceled, so a browser's EventSource never fires `onopen` (and the
// frontend never stops its polling fallback) before the watcher is actually
// observing filesystem changes (issue #119, case 3: the SSE listener and the
// watcher's initial fsnotify registration otherwise race). Passing a nil
// channel (or never calling this) disables the gate.
func (h *Handler) SetWatcherReady(ready <-chan struct{}) {
	h.ready = ready
}

// SetAdhocDirHook wires the file watcher's SetAdhocDir into the handler, so
// registering an ad-hoc file also starts watching its directory. Optional:
// without it the ad-hoc root still works, it just falls back to the
// frontend's polling rather than SSE push.
func (h *Handler) SetAdhocDirHook(fn func(prev, dir string)) {
	h.onAdhocDir = fn
}

// SetAllowedOrigins lists origins (scheme://host:port) that may call the API
// besides the server's own, e.g. the Vite dev server. Call it before Routes.
func (h *Handler) SetAllowedOrigins(origins []string) {
	h.allowedOrigins = origins
}

func (h *Handler) Routes(staticHandler http.Handler) http.Handler {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery(), corsMiddleware(h.allowedOrigins))

	r.GET("/health", h.Health)

	apiV1 := r.Group("/api/v1")
	{
		users := apiV1.Group("/users")
		users.GET("", h.ListUsers)
		users.POST("", h.CreateUser)
		users.GET("/:id", h.GetUser)
		users.PUT("/:id", h.UpdateUser)
		users.DELETE("/:id", h.DeleteUser)
	}

	// /api/files is intentionally outside /api/v1 because that's how the
	// parent issue (#1) specified the API surface.
	api := r.Group("/api")
	{
		api.GET("/help", h.Help)
		api.GET("/config", h.Config)
		api.GET("/dirs", h.ListDir)
		api.GET("/files", h.ListFiles)
		api.GET("/files/*path", h.ReadFile)
		api.PUT("/files/*path", h.WriteFile)
		api.GET("/stat/*path", h.StatFile)
		api.POST("/stat/batch", h.StatFileBatch)
		api.GET("/comments/*path", h.ListComments)
		api.POST("/comments/*path", h.CreateComment)
		api.PATCH("/comments/*path", h.UpdateComment)
		api.DELETE("/comments/*path", h.DeleteComment)
		api.POST("/replies/*path", h.AddReply)
		api.PATCH("/replies/*path", h.EditReply)
		api.DELETE("/replies/*path", h.DeleteReply)
		api.GET("/review/*path", h.ReviewMarkdown)
		api.POST("/ingest/*path", h.IngestFile)
		api.GET("/revisions/*path", h.Revisions)
		api.POST("/revisions/*path", h.CreateRevision)
		api.POST("/adhoc", h.Adhoc)
		api.GET("/adhoc", h.AdhocCurrent)
		api.GET("/events", h.Events)
		api.POST("/agents/register/*path", h.RegisterAgent)
		api.POST("/agents/send/*path", h.SendAgent)
		api.GET("/agents/status/*path", h.StatusAgent)
		api.GET("/summaries/*path", h.Summaries)
	}

	r.NoRoute(gin.WrapH(staticHandler))

	return r
}

func (h *Handler) Health(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// ReviewRootJSON is the public shape returned in /api/config under
// `review_roots`. Kept as its own type so the JSON surface is explicit and
// doesn't drift if files.Root grows internal fields.
type ReviewRootJSON struct {
	Name string `json:"name"`
	Path string `json:"path"`
	// Ephemeral marks the ad-hoc slot so the UI can render it without a
	// file tree (there is only ever one file in it).
	Ephemeral bool `json:"ephemeral,omitempty"`
}

// Config exposes the configured roots so the UI can render the root-tab bar.
// The legacy `review_root_name` / `review_root` fields are kept and point at
// the default (first) root so older clients keep working.
func (h *Handler) Config(c *gin.Context) {
	if h.roots == nil {
		c.JSON(http.StatusOK, gin.H{
			"review_root_name": "",
			"review_root":      "",
			"review_roots":     []ReviewRootJSON{},
		})
		return
	}
	list := h.roots.List()
	out := make([]ReviewRootJSON, len(list))
	for i, root := range list {
		out[i] = ReviewRootJSON{Name: root.Name, Path: root.Resolver.Root(), Ephemeral: root.Ephemeral}
	}
	def, defName := h.roots.Default()
	defPath := ""
	if def != nil {
		defPath = def.Root()
	}
	legacyName := defName
	if legacyName == "" && defPath != "" {
		legacyName = filepath.Base(defPath)
	}
	c.JSON(http.StatusOK, gin.H{
		"review_root_name": legacyName,
		"review_root":      defPath,
		"review_roots":     out,
	})
}

// corsMiddleware answers only pages served from this server's own origin or from
// one listed in allowed. The API has no authentication, so a request sent by any
// other page is refused outright, not merely left unreadable. The port counts:
// another local app on the same host name is still another site.
func corsMiddleware(allowed []string) gin.HandlerFunc {
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if !sameOrigin(origin, c.Request.Host) && !slices.Contains(allowed, origin) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "cross-origin requests are not allowed"})
				return
			}
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Vary", "Origin")
			c.Header("Access-Control-Allow-Credentials", "true")
		}
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Accept, Authorization, Content-Type")
		c.Header("Access-Control-Max-Age", "300")

		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// SetAgentSender injects the configured AI adapters before Routes is served.
func (h *Handler) SetAgentSender(sender agent.Sender) {
	h.agents = sender
}
