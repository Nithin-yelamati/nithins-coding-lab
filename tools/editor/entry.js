import { basicSetup } from "codemirror";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { python } from "@codemirror/lang-python";
import { tags as t } from "@lezer/highlight";

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: "#2838c4", fontWeight: "600" },
  { tag: [t.string, t.special(t.string)], color: "#b01c40" },
  { tag: [t.number, t.bool, t.null], color: "#1c7a4a" },
  { tag: t.comment, color: "#74768e" },
  { tag: [t.function(t.definition(t.variableName)), t.definition(t.className)], color: "#8a4b00" }
]);

const look = EditorView.theme({
  "&": { height: "100%", backgroundColor: "#fff", color: "#1b1c3a" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { caretColor: "#2838c4", padding: "14px 0" },
  ".cm-cursor": { borderLeftColor: "#2838c4", borderLeftWidth: "2px" },
  ".cm-gutters": { backgroundColor: "#fff", color: "#8b8da3", border: "none", paddingLeft: "8px" },
  ".cm-activeLine": { backgroundColor: "#2838c40a" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#1b1c3a" }
});

// Students type their own solutions. Text copied inside this editor can be pasted back;
// text from anywhere else can't. Phone keyboards can insert clipboard text without a paste
// event, so one sudden long insertion counts as a paste too.
const LONGEST_TYPED = 60;
const squash = text => text.replace(/\s+/g, " ").trim();
let ownText = ""; // the last text copied or cut here, kept when another problem opens

function rememberCopy(event, view) {
  const { state } = view;
  const picked = state.selection.ranges.filter(r => !r.empty).map(r => state.sliceDoc(r.from, r.to));
  // With nothing selected, the editor copies the whole line.
  ownText = squash(picked.length ? picked.join("\n") : state.selection.ranges.map(r => state.doc.lineAt(r.head).text).join("\n"));
}

function isOutsideText(tr) {
  if (!tr.docChanged || !tr.isUserEvent("input")) return false;
  const pasted = tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop");
  const pieces = [];
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => pieces.push(inserted.toString()));
  const added = squash(pieces.join("\n"));
  if (!added || added === ownText) return false;
  return pasted || pieces.some(text => squash(text).length > LONGEST_TYPED);
}

export function createEditor({ parent, onChange, onSubmit, onPasteBlocked, label }) {
  let quiet = false;
  const make = doc => EditorState.create({
    doc,
    extensions: [
      Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => { onSubmit(); return true; } }])),
      basicSetup,
      keymap.of([indentWithTab]),
      indentUnit.of("    "),
      EditorState.tabSize.of(4),
      python(),
      look,
      syntaxHighlighting(colours),
      EditorView.contentAttributes.of({ "aria-label": label }),
      EditorView.domEventObservers({ copy: rememberCopy, cut: rememberCopy }),
      EditorState.transactionFilter.of(tr => {
        if (!onPasteBlocked || !isOutsideText(tr)) return tr;
        onPasteBlocked();
        return [];
      }),
      EditorView.updateListener.of(u => { if (u.docChanged && !quiet) onChange(); })
    ]
  });
  const view = new EditorView({ parent, state: make("") });
  return {
    get value() { return view.state.doc.toString(); },
    // Opening another problem starts a new undo history.
    load(doc) { view.setState(make(doc)); },
    // Reset stays undoable with Ctrl+Z.
    replace(doc) {
      quiet = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
      quiet = false;
      onChange();
    },
    focus() { view.focus(); }
  };
}
