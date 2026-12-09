// Firebase Auth & Firestore SDK v10
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBskxCjh93LyX7G0g_U5KtdTkbnJ7pUYbc",
  authDomain: "hard-line-v3.firebaseapp.com",
  projectId: "hard-line-v3",
  storageBucket: "hard-line-v3.firebasestorage.app",
  messagingSenderId: "655285227110",
  appId: "1:655285227110:web:2b9ba0bcb7389bd3da67a7"
};

export const DRIVE_API_URL = "https://script.google.com/macros/s/AKfycbxTQooMx5ETliC4U_37Mvk0GaSpNCYT5VhiiVJF0k3uD4gwsd4NSRgml2IpA5sRZHqv/exec";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
