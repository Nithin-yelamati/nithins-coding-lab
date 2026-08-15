import { startAnonymousSession, getSavedSession } from "../firebase/firebase-service.js";

const form = document.querySelector("#nameForm");
const input = document.querySelector("#participantName");
const status = document.querySelector("#landingStatus");

const saved = getSavedSession();
if (saved?.name) {
  input.value = saved.name;
  status.textContent = `Welcome back, ${saved.name}.`;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const name = input.value.trim().replace(/\s+/g, " ");

  if (name.length < 2) {
    status.textContent = "Please enter at least 2 characters for your name.";
    input.focus();
    return;
  }

  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  button.innerHTML = "Starting…";
  status.textContent = "Creating your coding session…";

  try {
    const session = await startAnonymousSession(name);
    console.log("Coding session created:", session);
    status.textContent = "Opening the coding lab…";
    window.location.assign("student/");
  } catch (error) {
    console.error("Could not start coding session:", error);
    button.disabled = false;
    button.innerHTML = "Start Coding <span>→</span>";
    status.textContent = `Could not start: ${error.message || error}`;
  }
});
