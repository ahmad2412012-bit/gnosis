// js/firebase.js — تهيئة Firebase
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2fykejOeaOw-RNE2CvL5DOW5A91Ezvsg",
  authDomain: "gnosis-303f6.firebaseapp.com",
  projectId: "gnosis-303f6",
  storageBucket: "gnosis-303f6.firebasestorage.app",
  messagingSenderId: "1018127679204",
  appId: "1:1018127679204:web:3731d310a3ce948a1876f1",
  measurementId: "G-QKBGB1LWVQ"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);