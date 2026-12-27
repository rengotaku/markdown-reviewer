import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { renderCommentMarkdown } from "@/utils/commentMarkdown";
import type { EditPlace, PlacedEdits } from "@/utils/editHunks";
import { charDiff } from "@/utils/lineDiff";
import { alignUnits, contentBlockCount, type ContentBlock } from "./blockAlignment";

// AiEditMarks shows, in the text itself, what the open thread's AI reply
// changed (#453): the old text struck through in red right before the new
// text in green, with the characters that differ in a darker green.
//
// Decorations only, like DiffGutter: the old text is a widget, not document
// content, so the saved markdown and the unsaved state are untouched.

export interface AiEditPayload extends PlacedEdits {
  /** Index into `places` of the change being looked at. */
  current: number;
}

interface PluginState {
  payload: AiEditPayload;
  deco: DecorationSet;
  unitCount: number;
}

const key = new PluginKey<PluginState>("aiEditMarks");

export const NO_AI_EDITS: AiEditPayload = { places: [], unitCount: 0, groupSizes: [], current: 0 };

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
const ITEM_TYPES = new Set(["listItem", "taskItem"]);

const MARKER = /^\s*(?:>\s?)*\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;
const HEADING = /^\s*(#{1,6})\s+/;
const FENCE = /^\s*(?:```|~~~)/;
const DELIMITER_ROW = /^\s*\|?[\s:|-]*-[\s:|-]*$/;
const TABLE_ROW = /^\s*\|/;

/** The line's own text: without its list / quote / heading marker. */
const inlineSource = (line: string) => line.replace(MARKER, "").replace(HEADING, "").trim();

function cellsOf(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
}

/** Renders one line's inline markdown (html: false, same path as comments). */
function renderInline(target: HTMLElement, source: string): HTMLElement {
  target.innerHTML = renderCommentMarkdown(source);
  return target;
}

/** The removed lines as elements that fit where they are inserted: table rows
 *  among rows, list items among items, otherwise one block. */
function renderRemoved(lines: string[], target: ProseMirrorNode, isCurrent: boolean): HTMLElement[] {
  const make = (tag: string) => {
    const el = document.createElement(tag);
    el.className = isCurrent ? "ai-edit-del is-current" : "ai-edit-del";
    el.contentEditable = "false";
    el.dataset.testid = "ai-edit-del";
    return el;
  };
  if (target.type.name === "tableRow" && lines.every((l) => TABLE_ROW.test(l))) {
    return lines
      .filter((l) => !DELIMITER_ROW.test(l))
      .map((line) => {
        const tr = make("tr");
        for (const cell of cellsOf(line)) {
          tr.append(renderInline(document.createElement("td"), cell));
        }
        return tr;
      });
  }
  if (ITEM_TYPES.has(target.type.name)) {
    return lines.map((line) => renderInline(make("li"), inlineSource(line)));
  }
  const block = make("div");
  if (target.type.name === "codeBlock") {
    block.classList.add("ai-edit-del-code");
    block.textContent = lines.join("\n");
    return [block];
  }
  for (const line of lines) {
    if (FENCE.test(line) || (TABLE_ROW.test(line) && DELIMITER_ROW.test(line))) continue;
    const row = document.createElement("div");
    const level = HEADING.exec(line)?.[1].length;
    if (level) row.className = `ai-edit-del-h${level}`;
    renderInline(row, TABLE_ROW.test(line) ? cellsOf(line).join(" / ") : inlineSource(line));
    block.append(row);
  }
  return [block];
}

/** The text a unit's old markdown showed, to compare with the text on screen. */
function plainText(source: string, node: ProseMirrorNode): string {
  const lines = source.split("\n");
  if (node.type.name === "codeBlock") return lines.filter((l) => !FENCE.test(l)).join("\n");
  const el = document.createElement("div");
  return lines
    .flatMap((line) => (TABLE_ROW.test(line) ? cellsOf(line) : [inlineSource(line)]))
    .map((s) => renderInline(el, s).textContent?.trim() ?? "")
    .join(node.type.name === "tableRow" ? "" : " ");
}

/** Below this the lines have too little in common to mark characters. */
const SIMILAR_MIN = 0.3;
/** charDiff is O(n*m); past this the whole unit is just shown as changed. */
const MAX_CHAR_CELLS = 1_000_000;

/** Inline marks over the characters of `unit` that are not in `oldText`. */
function changedCharacters(unit: ContentBlock, oldText: string): Decoration[] {
  let text = "";
  const positions: number[] = [];
  unit.node.descendants((node, pos) => {
    if (LIST_TYPES.has(node.type.name)) return false; // nested items are their own units
    if (!node.isText) return true;
    for (let i = 0; i < node.nodeSize; i++) {
      text += /\s/.test(node.text![i]) && unit.node.type.name !== "codeBlock" ? " " : node.text![i];
      positions.push(unit.offset + 1 + pos + i);
    }
    return false;
  });
  const old = plainText(oldText, unit.node);
  if (old.length * text.length > MAX_CHAR_CELLS) return [];
  const { add, ratio } = charDiff(old, text);
  if (ratio < SIMILAR_MIN) return [];
  const decos: Decoration[] = [];
  let at = 0;
  for (const seg of add) {
    // One mark per run of adjacent positions: a segment can span text nodes.
    for (let i = at; seg.changed && i < at + seg.text.length; ) {
      let end = i + 1;
      while (end < at + seg.text.length && positions[end] === positions[end - 1] + 1) end++;
      decos.push(
        Decoration.inline(positions[i], positions[end - 1] + 1, { class: "ai-edit-char" })
      );
      i = end;
    }
    at += seg.text.length;
  }
  return decos;
}

/** Marks a unit as new text. A list item's nested lists are left alone. */
function markUnit(unit: ContentBlock, isCurrent: boolean): Decoration[] {
  const attrs = { class: isCurrent ? "ai-edit-add is-current" : "ai-edit-add" };
  if (!ITEM_TYPES.has(unit.node.type.name)) {
    return [Decoration.node(unit.offset, unit.offset + unit.node.nodeSize, attrs)];
  }
  const decos: Decoration[] = [];
  unit.node.forEach((child, childOffset) => {
    if (LIST_TYPES.has(child.type.name)) return;
    const from = unit.offset + 1 + childOffset;
    decos.push(Decoration.node(from, from + child.nodeSize, attrs));
  });
  return decos;
}

function removedWidgets(
  doc: ProseMirrorNode,
  { lines, anchor }: EditPlace["removed"][number],
  inMarkedUnit: boolean,
  target: ContentBlock,
  id: string,
  isCurrent: boolean
): Decoration[] {
  // A paragraph removed above a list or table goes above the whole of it.
  const isRow = target.node.type.name === "tableRow";
  const isItem = ITEM_TYPES.has(target.node.type.name);
  const fits =
    (!isRow && !isItem) ||
    (isRow && TABLE_ROW.test(lines[0])) ||
    (isItem && /^\s*([-*+]|\d+[.)])\s/.test(lines[0])) ||
    inMarkedUnit;
  let at = target;
  if (!fits) {
    const top = doc.resolve(target.offset);
    at = { offset: top.before(1), node: top.node(1) };
  }
  const pos = anchor.side === "before" ? at.offset : at.offset + at.node.nodeSize;
  return renderRemoved(lines, at.node, isCurrent).map((el, i) =>
    Decoration.widget(pos, () => el, {
      side: anchor.side === "before" ? -1 : 1,
      ignoreSelection: true,
      key: `ai-edit-${id}-${i}-${isCurrent}-${el.innerHTML}`,
    })
  );
}

function buildDeco(doc: ProseMirrorNode, payload: AiEditPayload): DecorationSet {
  if (payload.places.length === 0) return DecorationSet.empty;
  const targets = alignUnits(doc, payload.unitCount, payload.groupSizes);
  if (!targets) return DecorationSet.empty;
  const decos: Decoration[] = [];
  payload.places.forEach((place, index) => {
    const isCurrent = index === payload.current;
    const marked = new Set<number>();
    for (const { index: unitIndex, oldText } of place.units) {
      const unit = targets[unitIndex];
      // Several units map to one node when the block is labelled as a whole.
      if (!unit || marked.has(unit.offset)) continue;
      marked.add(unit.offset);
      decos.push(...markUnit(unit, isCurrent));
      if (oldText !== null) decos.push(...changedCharacters(unit, oldText));
    }
    place.removed.forEach((group, k) => {
      const target = targets[group.anchor.unit];
      if (!target) return;
      const inMarkedUnit = group.anchor.side === "before" && marked.has(target.offset);
      decos.push(
        ...removedWidgets(doc, group, inMarkedUnit, target, `${index}-${k}`, isCurrent)
      );
    });
  });
  return DecorationSet.create(doc, decos);
}

function built(doc: ProseMirrorNode, payload: AiEditPayload): PluginState {
  return { payload, deco: buildDeco(doc, payload), unitCount: contentBlockCount(doc) };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    aiEditMarks: {
      /** Show these changes in the text; NO_AI_EDITS clears them. */
      setAiEditMarks: (payload: AiEditPayload) => ReturnType;
    };
  }
}

export const AiEditMarks = Extension.create({
  name: "aiEditMarks",

  addProseMirrorPlugins() {
    return [
      new Plugin<PluginState>({
        key,
        state: {
          init: () => ({ payload: NO_AI_EDITS, deco: DecorationSet.empty, unitCount: 0 }),
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(key) as AiEditPayload | undefined;
            if (meta) return built(newState.doc, meta);
            if (!tr.docChanged || value.payload.places.length === 0) return value;
            // The whole document was replaced (the file was reloaded).
            if (tr.mapping.maps.length > 0 && replacesAll(tr.before, tr.mapping.maps[0])) {
              return built(newState.doc, value.payload);
            }
            // Typing: follow the text, as DiffGutter does, until a block is
            // added or removed and the unit indices no longer line up.
            if (contentBlockCount(newState.doc) !== value.unitCount) {
              return { ...value, deco: DecorationSet.empty };
            }
            return { ...value, deco: value.deco.map(tr.mapping, newState.doc) };
          },
        },
        props: {
          decorations(state) {
            return key.getState(state)?.deco ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setAiEditMarks:
        (payload: AiEditPayload) =>
        ({ tr, dispatch }) => {
          if (dispatch) dispatch(tr.setMeta(key, payload));
          return true;
        },
    };
  },
});

function replacesAll(
  before: ProseMirrorNode,
  map: { forEach: (f: (from: number, to: number) => void) => void }
): boolean {
  let all = false;
  map.forEach((from, to) => {
    if (from === 0 && to === before.content.size) all = true;
  });
  return all;
}
