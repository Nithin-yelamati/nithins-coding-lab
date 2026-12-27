// Hints work in two layers: written hints that ship with each question, and
// optional AI help through a small backend (see ai-worker/README.md).
import { AI_HINT_URL } from "../firebase/firebase-config.js";
import { getIdToken } from "../firebase/firebase-service.js";

export const aiEnabled = () => Boolean(AI_HINT_URL);

const EXPLANATIONS = [
  [/IndentationError: expected an indented block/, "Python expected indented code after a line ending in a colon (:). Add 4 spaces before the lines that belong inside it."],
  [/IndentationError|TabError/, "The spaces at the start of your lines don't match. Lines in the same block need exactly the same indentation."],
  [/SyntaxError: '[([{]' was never closed/, "You opened a bracket but never closed it. Count the brackets on the line shown."],
  [/SyntaxError: unterminated string/, "A piece of text is missing its closing quote. Check the quotes on the line shown."],
  [/SyntaxError: expected ':'/, "Lines that start with if, elif, else, for, while or def must end with a colon (:)."],
  [/SyntaxError: invalid syntax.*==/s, "Use == to compare two values and = to store a value."],
  [/SyntaxError/, "Python could not understand the line shown. Look for a missing colon, quote, bracket or comma, on that line or the one before it."],
  [/NameError: name '(.+?)' is not defined/, "Python doesn't know the name \"$1\". Check the spelling and capital letters, and make sure you create it before you use it."],
  [/TypeError: can only concatenate str|TypeError: unsupported operand type/, "You are mixing types, such as text and a number. Convert with int(...) or str(...) first. input() always gives you text."],
  [/TypeError: '.+' object is not callable/, "You used round brackets on something that isn't a function. Did you name a variable after a built-in such as sum, max or list?"],
  [/TypeError: .*missing \d+ required/, "You called a function without giving it all the values it needs."],
  [/ValueError: invalid literal for int\(\)/, "int() was given text that isn't a whole number. If a line holds several numbers, split it first: input().split()."],
  [/ValueError: .*unpack/, "The number of variables on the left doesn't match the number of values on the right."],
  [/IndexError/, "You asked for a position that doesn't exist. Positions start at 0, so the last one is len(...) - 1."],
  [/KeyError/, "That key isn't in the dictionary. Check with \"in\" first, or use .get(key, default)."],
  [/ZeroDivisionError/, "You divided by zero. Check the value before dividing."],
  [/AttributeError: '(.+?)' object has no attribute '(.+?)'/, "A $1 value has no \"$2\". Check the spelling, and check that the variable holds the type you expect."],
  [/RecursionError/, "Your function keeps calling itself. Add a base case that returns without another call."],
  [/EOFError/, "Your code called input() more times than there are input lines. Add lines to Custom input, or read less."],
  [/Time limit exceeded/, "Your program never finished. Check that the condition of your while loop eventually becomes False."],
  [/Too much output/, "Your program printed far too much, usually from a loop that doesn't stop."]
];

export function explainError(text) {
  for (const [pattern, message] of EXPLANATIONS) {
    const match = String(text).match(pattern);
    if (match) return message.replace(/\$(\d)/g, (_, n) => match[n] ?? "");
  }
  return "Read the last line of the error first: it says what went wrong. The line number above it says where.";
}

export async function askAI({ mode, question, code, error }) {
  const response = await fetch(AI_HINT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getIdToken()}` },
    body: JSON.stringify({
      mode,
      title: question.title,
      description: question.description.replace(/<[^>]+>/g, ""),
      code: code.slice(0, 6000),
      error: String(error || "").slice(-1500)
    }),
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.text) throw new Error(data.error || "The AI helper is not available right now.");
  return data.text;
}
