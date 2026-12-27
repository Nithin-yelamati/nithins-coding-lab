import { basicSetup } from "codemirror";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";

export function createEditor({ parent, onChange, onSubmit, label }) {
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
      oneDark,
      EditorView.contentAttributes.of({ "aria-label": label }),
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
