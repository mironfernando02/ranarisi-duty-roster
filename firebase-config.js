// Firebase SDK v10 (Browser / GitHub Pages CDN)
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

// ⚠️ Firebase Console -> Firestore Database වල කට්ටියගේ data තියෙන 
// Collection එකේ හරියටම නම මෙතනට දාන්න
export const PERSONNEL_COLLECTION = "hardline_personnel";

// දිනපතා Save කරන Rosters තියෙන Collection නම (මේක auto හැදෙනවා)
export const ROSTERS_COLLECTION = "daily_duty_rosters";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
