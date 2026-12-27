import {
  loadFirebase, isFirebaseReady, startStudentSession, getSavedSession,
  currentStudent, endStudentSession, signInWithGoogle
} from "../firebase/firebase-service.js";

const form = document.querySelector("#nameForm");
const input = document.querySelector("#participantName");
const status = document.querySelector("#landingStatus");
const startButton = form.querySelector("button[type='submit']");
const googleButton = document.querySelector("#googleStart");
const saved = getSavedSession();

if (saved) {
  input.value = saved.name;
  status.textContent = `Welcome back, ${saved.name}.`;
}

// Loaded before the click, because browsers block popups that open late.
if (isFirebaseReady()) {
  loadFirebase().then(() => googleButton.classList.remove("hidden")).catch(error => console.warn(error));
}

function busy(on) {
  startButton.disabled = googleButton.disabled = on;
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const name = input.value.trim().replace(/\s+/g, " ");
  if (name.length < 2) {
    status.textContent = "Please enter at least 2 characters for your name.";
    input.focus();
    return;
  }

  busy(true);
  status.textContent = "Opening the coding lab…";
  try {
    await loadFirebase();
    const changed = saved && saved.name.toLowerCase() !== name.toLowerCase();
    // A different name usually means a different person on a shared computer.
    if (changed && confirm(`${saved.name} was using this browser.\n\nOK: start fresh as ${name}. If ${saved.name} is a guest, their progress here can't be opened again.\nCancel: go back.`)) {
      await endStudentSession();
    } else if (changed) {
      input.value = saved.name;
      status.textContent = `Still signed in as ${saved.name}.`;
      busy(false);
      return;
    }
    await startStudentSession(name);
    location.assign("student/");
  } catch (error) {
    console.error(error);
    busy(false);
    status.textContent = "Could not start. Check your internet connection and try again.";
  }
});

googleButton.addEventListener("click", async () => {
  const guest = currentStudent();
  const keepGuest = Boolean(saved && guest && !guest.google
    && confirm(`Add ${saved.name}'s progress on this browser to your Google account?\n\nChoose Cancel if ${saved.name} is someone else.`));
  busy(true);
  try {
    await signInWithGoogle({ name: keepGuest ? saved.name : "", keepGuest });
    location.assign("student/");
  } catch (error) {
    console.warn(error);
    busy(false);
    status.textContent = /popup-closed|cancelled-popup/.test(error.code) ? ""
      : /operation-not-allowed|unauthorized-domain/.test(error.code) ? "Google sign-in isn't switched on for this lab yet. You can start with your name."
      : "Google sign-in didn't work. Try again, or start with your name.";
  }
});
