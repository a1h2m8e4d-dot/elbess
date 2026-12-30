import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  collection,
  doc,
  getFirestore,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

// ضع بيانات مشروع Firebase هنا من إعدادات التطبيق في Firebase Console.
const firebaseConfig = {
  apiKey: "AIzaSyAchC2TJjsXJRRlYt70ZaKpeTnMg8gs_cs",
  authDomain: "elbess-ab93d.firebaseapp.com",
  projectId: "elbess-ab93d",
  storageBucket: "elbess-ab93d.firebasestorage.app",
  messagingSenderId: "720842888216",
  appId: "1:720842888216:web:a93c82fde2b431f9259f6d",
};

const $ = (selector) => document.querySelector(selector);
const loading = $("#loading");
const loginScreen = $("#login-screen");
const appScreen = $("#app-screen");
const clientsView = $("#clients-view");
const clientView = $("#client-view");
const clientsList = $("#clients-list");
const transactionsList = $("#transactions-list");
const clientDialog = $("#client-dialog");
const transactionDialog = $("#transaction-dialog");
const currency = new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 });
const dateFormatter = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" });

let auth;
let db;
let currentUser = null;
let clients = [];
let selectedClientId = null;
let transactionsUnsubscribe = null;
let transactionMode = "pay";
let busy = false;
let deferredInstallPrompt = null;

function updateInstallButtons() {
  const isInstalled = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  document.querySelectorAll("[data-install-app]").forEach((button) => {
    button.hidden = isInstalled;
  });
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  updateInstallButtons();
  showToast("تم تثبيت التطبيق بنجاح.");
});

document.querySelectorAll("[data-install-app]").forEach((button) => {
  button.addEventListener("click", async () => {
    if (!deferredInstallPrompt) {
      showToast("للتثبيت، افتح قائمة المتصفح واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».", "info");
      return;
    }

    const installPrompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    await installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === "accepted") showToast("جارٍ تثبيت التطبيق...");
  });
});

updateInstallButtons();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js")
      .catch((error) => {
        console.error("تعذر تسجيل Service Worker:", error);
        showToast("تعذر تفعيل دعم تثبيت التطبيق. تحقق من تشغيله عبر HTTPS أو localhost.", "error");
      });
  });
}

const configured = Object.values(firebaseConfig).every(Boolean);
if (configured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (user) {
      loginScreen.hidden = true;
      appScreen.hidden = false;
      setLoading(true);
      listenForClients();
      showClient(selectedClientId);
    } else {
      stopListeners();
      clients = [];
      selectedClientId = null;
      appScreen.hidden = true;
      loginScreen.hidden = false;
      setLoading(false);
    }
  }, (error) => {
    console.error("تعذر التحقق من جلسة المستخدم:", error);
    showToast("تعذر التحقق من تسجيل الدخول. أعد تحميل الصفحة.", "error");
    setLoading(false);
  });
} else {
  loginScreen.hidden = false;
  $("#config-warning").textContent = "أضف بيانات firebaseConfig في ملف app.js أولاً لتفعيل الاتصال بخدمات Firebase.";
  $("#config-warning").hidden = false;
  $("#login-button").disabled = true;
  setLoading(false);
}

function setLoading(value) {
  loading.hidden = !value;
}

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  $("#toast-region").append(toast);
  window.setTimeout(() => toast.remove(), 3600);
}

function money(value) {
  return `${currency.format(Number(value) || 0)} ج`;
}

function toCents(value) {
  return Math.round(Number(value) * 100);
}

function fromCents(value) {
  return value / 100;
}

function stopListeners() {
  if (transactionsUnsubscribe) transactionsUnsubscribe();
  transactionsUnsubscribe = null;
  if (clientsUnsubscribe) clientsUnsubscribe();
  clientsUnsubscribe = null;
}

let clientsUnsubscribe = null;

function listenForClients() {
  if (!currentUser || !db) return;
  if (clientsUnsubscribe) clientsUnsubscribe();
  let initialSnapshot = true;
  clientsUnsubscribe = onSnapshot(collection(db, "clients"), (snapshot) => {
    clients = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderClients();
    if (selectedClientId && !clients.some((client) => client.id === selectedClientId)) {
      showClient(null);
    } else if (selectedClientId) {
      renderClientHeader();
    }
    if (initialSnapshot) {
      initialSnapshot = false;
      setLoading(false);
    }
  }, (error) => {
    console.error("تعذر تحميل العملاء:", error);
    showToast("تعذر تحميل بيانات العملاء. تحقق من اتصالك وقواعد الأمان.", "error");
    if (initialSnapshot) setLoading(false);
  });
}

function renderClients() {
  const search = $("#search-input").value.trim().toLocaleLowerCase("ar");
  const filtered = clients.filter((client) =>
    String(client.name || "").toLocaleLowerCase("ar").includes(search) ||
    String(client.phone || "").toLocaleLowerCase("ar").includes(search)
  );
  const total = clients.reduce((sum, client) => sum + Number(client.balance || 0), 0);
  const owing = clients.filter((client) => Number(client.balance || 0) > 0).length;
  $("#total-balance").textContent = money(total);
  $("#owing-count").textContent = currency.format(owing);
  $("#client-count").textContent = `${currency.format(clients.length)} ${clients.length === 1 ? "عميل" : "عميل"}`;
  clientsList.replaceChildren(...filtered.map(makeClientCard));
  $("#empty-state").hidden = clients.length > 0;
  if (clients.length > 0 && filtered.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "لا توجد نتائج مطابقة للبحث.";
    clientsList.append(empty);
  }
}

function makeClientCard(client) {
  const button = document.createElement("button");
  button.className = "client-card";
  button.type = "button";
  button.addEventListener("click", () => showClient(client.id));

  const avatar = document.createElement("span");
  avatar.className = "client-avatar";
  avatar.textContent = String(client.name || "?").trim().charAt(0) || "?";
  const info = document.createElement("span");
  info.className = "client-info";
  const name = document.createElement("strong");
  name.textContent = client.name || "بدون اسم";
  const phone = document.createElement("small");
  phone.textContent = client.phone || "لا يوجد رقم تليفون";
  info.append(name, phone);

  const balance = Number(client.balance || 0);
  const balanceBox = document.createElement("span");
  balanceBox.className = `client-balance ${balance > 0 ? "amount-debt" : "amount-clear"}`;
  const amount = document.createElement("strong");
  amount.textContent = money(balance);
  const caption = document.createElement("small");
  caption.textContent = balance > 0 ? "متبقي عليه" : "الحساب مُصفّى";
  balanceBox.append(amount, caption);
  button.append(avatar, info, balanceBox);
  return button;
}

function showClient(clientId) {
  selectedClientId = clientId;
  const client = clients.find((item) => item.id === clientId);
  clientsView.hidden = Boolean(client);
  clientView.hidden = !client;
  if (transactionsUnsubscribe) transactionsUnsubscribe();
  transactionsUnsubscribe = null;
  if (!client || !currentUser) return;
  renderClientHeader();
  setLoading(true);
  let initialSnapshot = true;
  transactionsUnsubscribe = onSnapshot(collection(db, "clients", client.id, "transactions"), (snapshot) => {
    const transactions = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    transactions.sort((a, b) => {
      const dateOrder = String(b.date || "").localeCompare(String(a.date || ""));
      if (dateOrder) return dateOrder;
      const aTime = a.createdAt?.toMillis?.() || 0;
      const bTime = b.createdAt?.toMillis?.() || 0;
      return bTime - aTime;
    });
    renderTransactions(transactions);
    if (initialSnapshot) {
      initialSnapshot = false;
      setLoading(false);
    }
  }, (error) => {
    console.error("تعذر تحميل سجل الحركات:", error);
    showToast("تعذر تحميل سجل الحركات.", "error");
    if (initialSnapshot) setLoading(false);
  });
}

function renderClientHeader() {
  const client = clients.find((item) => item.id === selectedClientId);
  if (!client) return;
  $("#detail-avatar").textContent = String(client.name || "?").trim().charAt(0) || "?";
  $("#detail-name").textContent = client.name || "بدون اسم";
  $("#detail-phone").textContent = client.phone || "لا يوجد رقم تليفون";
  const balance = Number(client.balance || 0);
  $("#detail-balance").textContent = money(balance);
  $("#detail-balance").className = balance > 0 ? "amount-debt" : "amount-clear";
}

function renderTransactions(transactions) {
  $("#transaction-count").textContent = `${currency.format(transactions.length)} حركة`;
  $("#transactions-empty").hidden = transactions.length > 0;
  transactionsList.replaceChildren(...transactions.map(makeTransactionRow));
}

function makeTransactionRow(transaction) {
  const isPayment = transaction.type === "pay";
  const row = document.createElement("article");
  row.className = "transaction-row";
  const icon = document.createElement("span");
  icon.className = `transaction-symbol ${isPayment ? "pay" : "add"}`;
  icon.textContent = isPayment ? "−" : "+";
  const main = document.createElement("div");
  main.className = "transaction-main";
  const title = document.createElement("div");
  title.className = "transaction-title";
  title.textContent = isPayment ? "دفعة مستلمة" : (transaction.note === "رصيد افتتاحي" ? "رصيد افتتاحي" : "إضافة مديونية");
  const note = document.createElement("div");
  note.className = "transaction-note";
  note.textContent = transaction.note || (isPayment ? "دفعة" : "مديونية جديدة");
  const date = document.createElement("div");
  date.className = "transaction-meta";
  date.textContent = formatDate(transaction.date);
  main.append(title, note, date);
  const value = document.createElement("div");
  value.className = "transaction-value";
  const amount = document.createElement("strong");
  amount.className = isPayment ? "amount-clear" : "amount-debt";
  amount.textContent = `${isPayment ? "−" : "+"} ${money(transaction.amount)}`;
  const remaining = document.createElement("small");
  remaining.textContent = `الباقي: ${money(transaction.balanceAfter)}`;
  value.append(amount, remaining);
  row.append(icon, main, value);
  return row;
}

function formatDate(value) {
  if (!value) return "تاريخ غير محدد";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : dateFormatter.format(parsed);
}

function setFormBusy(form, value) {
  for (const element of form.querySelectorAll("button, input")) element.disabled = value;
}

function authErrorMessage(error) {
  const messages = {
    "auth/invalid-credential": "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    "auth/user-not-found": "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    "auth/wrong-password": "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    "auth/invalid-email": "صيغة البريد الإلكتروني غير صحيحة.",
    "auth/too-many-requests": "محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.",
    "auth/network-request-failed": "تعذر الاتصال بالإنترنت. تحقق من اتصالك.",
    "auth/operation-not-allowed": "تسجيل الدخول بالبريد وكلمة المرور غير مفعّل في Firebase.",
  };
  return messages[error.code] || "تعذر تسجيل الدخول. تحقق من البيانات وإعدادات Firebase.";
}

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!configured || busy) return;
  const form = event.currentTarget;
  const errorNode = $("#login-error");
  errorNode.hidden = true;
  busy = true;
  setLoading(true);
  setFormBusy(form, true);
  let signedIn = false;
  try {
    await signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value);
    signedIn = true;
  } catch (error) {
    console.error("فشل تسجيل الدخول:", error);
    errorNode.textContent = authErrorMessage(error);
    errorNode.hidden = false;
  } finally {
    busy = false;
    setFormBusy(form, false);
    if (!signedIn) setLoading(false);
  }
});

$("#logout-button").addEventListener("click", async () => {
  if (busy) return;
  busy = true;
  setLoading(true);
  try {
    await signOut(auth);
  } catch (error) {
    console.error("فشل تسجيل الخروج:", error);
    showToast("تعذر تسجيل الخروج. حاول مرة أخرى.", "error");
  } finally {
    busy = false;
    setLoading(false);
  }
});

$("#search-input").addEventListener("input", renderClients);
$("#add-client-button").addEventListener("click", () => {
  $("#client-form").reset();
  $("#opening-balance").value = "0";
  clientDialog.showModal();
});
document.querySelectorAll("[data-open-add-client]").forEach((button) => button.addEventListener("click", () => $("#add-client-button").click()));
document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
$("#back-button").addEventListener("click", () => showClient(null));

$("#client-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy || !currentUser) return;
  const form = event.currentTarget;
  const name = $("#client-name").value.trim();
  const phone = $("#client-phone").value.trim();
  const openingCents = toCents($("#opening-balance").value);
  if (!name) return showToast("اكتب اسم العميل.", "error");
  if (!Number.isFinite(openingCents) || openingCents < 0) return showToast("الرصيد الافتتاحي يجب أن يكون صفراً أو أكثر.", "error");
  const clientRef = doc(collection(db, "clients"));
  const initialTransactionRef = doc(collection(db, "clients", clientRef.id, "transactions"));
  busy = true;
  setLoading(true);
  setFormBusy(form, true);
  try {
    await runTransaction(db, async (transaction) => {
      transaction.set(clientRef, {
        name,
        phone,
        balance: fromCents(openingCents),
        createdAt: serverTimestamp(),
      });
      if (openingCents > 0) {
        transaction.set(initialTransactionRef, {
          type: "add",
          amount: fromCents(openingCents),
          note: "رصيد افتتاحي",
          date: todayLocal(),
          balanceAfter: fromCents(openingCents),
          createdAt: serverTimestamp(),
        });
      }
    });
    clientDialog.close();
    form.reset();
    showToast("تمت إضافة العميل بنجاح.");
  } catch (error) {
    console.error("تعذرت إضافة العميل:", error);
    showToast("تعذرت إضافة العميل. تحقق من الاتصال والصلاحيات.", "error");
  } finally {
    busy = false;
    setFormBusy(form, false);
    setLoading(false);
  }
});

function openTransactionDialog(type) {
  transactionMode = type;
  const isPayment = type === "pay";
  $("#transaction-eyebrow").textContent = isPayment ? "تسجيل دفعة" : "إضافة للحساب";
  $("#transaction-title").textContent = isPayment ? "استلام دفعة" : "إضافة مديونية";
  $("#transaction-note-label").textContent = isPayment ? "ملاحظة / طريقة الدفع (اختياري)" : "تفاصيل / سبب الزيادة";
  $("#transaction-note").required = !isPayment;
  $("#transaction-note").placeholder = isPayment ? "مثال: كاش، فودافون كاش" : "مثال: بضاعة، فاتورة جديدة";
  $("#transaction-submit").className = `button ${isPayment ? "payment-submit" : "debt-submit"}`;
  $("#transaction-submit").style.background = isPayment ? "var(--green)" : "var(--red)";
  $("#transaction-submit").style.color = "white";
  $("#transaction-form").reset();
  $("#transaction-date").value = todayLocal();
  $("#transaction-form-error").hidden = true;
  transactionDialog.showModal();
}

$("#payment-button").addEventListener("click", () => openTransactionDialog("pay"));
$("#debt-button").addEventListener("click", () => openTransactionDialog("add"));

$("#transaction-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy || !currentUser || !selectedClientId) return;
  const form = event.currentTarget;
  const amountCents = toCents($("#transaction-amount").value);
  const note = $("#transaction-note").value.trim();
  const date = $("#transaction-date").value;
  const errorNode = $("#transaction-form-error");
  errorNode.hidden = true;
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    errorNode.textContent = "أدخل مبلغاً أكبر من صفر.";
    errorNode.hidden = false;
    return;
  }
  if (transactionMode === "add" && !note) {
    errorNode.textContent = "اكتب تفاصيل أو سبب المديونية.";
    errorNode.hidden = false;
    return;
  }
  if (!date) {
    errorNode.textContent = "اختر تاريخ الحركة.";
    errorNode.hidden = false;
    return;
  }

  const clientRef = doc(db, "clients", selectedClientId);
  const transactionRef = doc(collection(db, "clients", selectedClientId, "transactions"));
  busy = true;
  setLoading(true);
  setFormBusy(form, true);
  try {
    await runTransaction(db, async (firestoreTransaction) => {
      const clientSnapshot = await firestoreTransaction.get(clientRef);
      if (!clientSnapshot.exists()) throw new Error("CLIENT_NOT_FOUND");
      const currentBalanceCents = toCents(clientSnapshot.data().balance || 0);
      if (transactionMode === "pay" && amountCents > currentBalanceCents) {
        throw new Error("PAYMENT_EXCEEDS_BALANCE");
      }
      const nextBalanceCents = transactionMode === "pay"
        ? currentBalanceCents - amountCents
        : currentBalanceCents + amountCents;
      firestoreTransaction.update(clientRef, { balance: fromCents(nextBalanceCents) });
      firestoreTransaction.set(transactionRef, {
        type: transactionMode,
        amount: fromCents(amountCents),
        note: note || (transactionMode === "pay" ? "دفعة" : ""),
        date,
        balanceAfter: fromCents(nextBalanceCents),
        createdAt: serverTimestamp(),
      });
    });
    transactionDialog.close();
    form.reset();
    showToast(transactionMode === "pay" ? "تم تسجيل الدفعة بنجاح." : "تمت إضافة المديونية بنجاح.");
  } catch (error) {
    console.error("تعذر حفظ الحركة:", error);
    if (error.message === "PAYMENT_EXCEEDS_BALANCE") {
      errorNode.textContent = "قيمة الدفعة أكبر من الرصيد المتبقي على العميل.";
      errorNode.hidden = false;
    } else if (error.message === "CLIENT_NOT_FOUND") {
      errorNode.textContent = "لم يعد هذا العميل موجوداً. ارجع إلى قائمة العملاء.";
      errorNode.hidden = false;
    } else {
      showToast("تعذر حفظ الحركة. تحقق من الاتصال والصلاحيات.", "error");
    }
  } finally {
    busy = false;
    setFormBusy(form, false);
    setLoading(false);
  }
});

function todayLocal() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}
