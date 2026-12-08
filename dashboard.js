import { auth, db } from "./firebase-config.js";
import { checkFile, uploadPrivate, extOf, signedUrl } from "./files.js";
import { mountChat } from "./chatbot.js";
import { logAudit } from "./audit.js";
import { icon } from "./icons.js";
import { esc, tag, when, toast, ask, entry, cap, reqText, isOpen, slotsLeft, levelText, durText, LEVELS, yearNo, syStart, curTerm, firstRenewalTerm, termLabel, coverFull, MAX_FAILED_SUBJECTS, peso, meets, coverage, coverText, tierText, tiersOf, TIER_NAME } from "./core.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, getDoc, setDoc, updateDoc, addDoc, getDocs, collection, query, where, serverTimestamp, arrayUnion, runTransaction }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* Content supplied by the project owner. Admins can override it in Scholarship Management (settings/scholarship). */
const DEF = {
  benefits: ["Full Tuition: 100% coverage of college tuition and school fees.", "Monthly Allowance: Financial stipend for daily expenses.", "Part-Time Work: Opportunities for work during semestral and Christmas breaks.", "Enrichment and Internships: Developmental activities and career training.", "Job Opportunities: Potential employment opportunities with the SM Group after graduation."],
  courses: ["BS in Computer Science", "Engineering: Computer, Mechanical, Civil, Electrical, Electronics", "Information Technology", "Accountancy, Accounting, Internal Auditing, Information Systems", "BSBA: Management and Financial Management", "Elementary or Secondary Education"],
  quals: ["Must be a Filipino citizen.", "Incoming college freshman; Grade 12 graduate (public or private) or ALS completer, subject to program rules.", "Completed Grade 10 in a public high school; private school graduates must meet the applicable DepEd voucher requirement.", "General Weighted Average of at least 92% (or equivalent) for the first semester of Grade 12.", "Total annual family household income of ₱250,000 or less."],
  docs: ["Report card", "Proof of household income", "Birth certificate"],
  instructions: "1. Complete your profile.  2. Submit the examination application.  3. Wait for admin review.  4. Take the exam on your published schedule.  5. If you pass, upload your documents.  6. Wait for the final decision.",
  deadlines: "No deadline has been published yet. Check Announcements."
};
const S = { };
const $ = id => document.getElementById(id);
const TITLES = { announcements: "Announcements", home: "Home", profile: "Profile", apply: "Apply for Exam", documents: "Documents", browse: "Browse Scholarships", scholarship: "Scholarship" };
let page = "home";

const ICON = Object.fromEntries(Object.keys(TITLES).map(k => [k, icon(k === "documents" ? "docs" : k)]));
/* Profile lives in the account dropdown (top right), not in the sidebar. */
const SHORT = { announcements: "News", home: "Home", apply: "Exam", documents: "Docs", browse: "Browse", scholarship: "Program" }; /* labels for the phone tab bar */
const navHtml = () => Object.entries(TITLES).filter(([k]) => k !== "profile").map(([k, v]) => `<button data-p="${k}"><span class="ic">${ICON[k]}</span><span class="full">${v}</span><span class="short">${SHORT[k] || v}</span></button>`).join("");
$("nav").innerHTML = navHtml();

onAuthStateChanged(auth, async u => {
  if (!u) return;
  S.u = u;
  mountChat(() => ({ docs: S.set?.docs || [] }));
  try { await load(); render(); popups().catch(console.warn); } catch (e) { console.error(e); $("view").innerHTML = `<div class="card"><p class="note">Could not load your data (${esc(e.code || e.message)}). Check that Firestore is enabled and the rules are published.</p></div>`; }
});

async function load() {
  const u = S.u;
  let p = await getDoc(doc(db, "users", u.uid));
  if (!p.exists()) {
    await setDoc(doc(db, "users", u.uid), { role: "student", name: u.displayName || "", email: u.email, createdAt: serverTimestamp() });
    p = await getDoc(doc(db, "users", u.uid));
  }
  S.prof = p.data();
  if (S.prof.photoPath && S.photoFor !== S.prof.photoPath) {
    try { S.photoUrl = await signedUrl(S.prof.photoPath); S.photoFor = S.prof.photoPath; } catch (e) { console.warn("Photo not loaded:", e.message); S.photoUrl = ""; }
  }
  S.chg = (await getDocs(query(collection(db, "changeRequests"), where("uid", "==", u.uid)))).docs.map(x => ({ id: x.id, ...x.data() })).sort((x, y) => (y.createdAt?.seconds || 0) - (x.createdAt?.seconds || 0));
  try {
    S.pay = (await getDocs(query(collection(db, "payouts"), where("uid", "==", u.uid)))).docs.map(x => ({ id: x.id, ...x.data() })).sort((x, y) => (y.sentAt?.seconds || 0) - (x.sentAt?.seconds || 0));
  } catch (e) { console.warn("Payouts not loaded:", e.code || e.message); S.pay = []; }
  S.app = (await getDoc(doc(db, "applications", u.uid))).data() || null;
  S.schos = (await getDocs(collection(db, "scholarships"))).docs.map(d => ({ id: d.id, ...d.data() }));
  S.sapps = {};
  (await getDocs(query(collection(db, "scholarshipApps"), where("uid", "==", u.uid)))).forEach(d => S.sapps[d.data().schoId] = d.data());
  S.ren = {};
  try { (await getDocs(query(collection(db, "renewals"), where("uid", "==", u.uid)))).forEach(d => { S.ren[d.id] = d.data(); }); } catch (e) { console.warn("Renewals not loaded:", e.code || e.message); }
  const st = await getDoc(doc(db, "settings", "scholarship"));
  S.set = { ...DEF, ...(st.exists() ? st.data() : {}) };
  const byTime = (a, b) => (b.ts?.seconds || 0) - (a.ts?.seconds || 0);
  S.ann = (await getDocs(query(collection(db, "announcements"), where("status", "==", "published")))).docs.map(d => d.data()).sort(byTime);
  S.docs = {};
  (await getDocs(query(collection(db, "documents"), where("uid", "==", u.uid)))).forEach(d => S.docs[d.data().key] = d.data());
  S.notes = (await getDocs(query(collection(db, "notifications"), where("uid", "==", u.uid)))).docs.map(d => d.data()).sort(byTime);
  const seen = +localStorage.getItem("avz_seen_" + u.uid) || 0;
  $("dot").hidden = !(S.notes.some(n => (n.ts?.seconds || 0) * 1000 > seen) || S.ann.some(n => (n.ts?.seconds || 0) * 1000 > seen));
}

const aud = o => logAudit(o).catch(e => console.warn("Audit not written:", e));
const notify = (text) => addDoc(collection(db, "notifications"), { uid: S.u.uid, text, ts: serverTimestamp() });
const profDone = () => !!(S.prof.name && S.prof.phone && S.prof.school && S.prof.course);
/* Maximum exam attempts per student (1 + retakes). Keep in sync with firestore.rules. */
const maxExam = () => 2 + (a()?.examBonus || 0); /* 2 attempts, plus any extra the admin allows */
const examTry = () => a()?.examAttempt || 1;
/* Exam applications the admin rejected can be fixed and sent again, up to MAX_APP times in total. Keep in sync with firestore.rules. */
const MAX_APP = 3;
const appTry = () => a()?.appTry || 1;
const a = () => S.app;
/* Document deadline set by the admin when the pass result is published. */
const lateDocs = () => { if (a()?.docsForfeited) return true; const t = a()?.docsDueAt?.toDate?.(); return !!t && t < new Date(); };
const deadlineNote = () => { const A = a(); if (A?.docsForfeited) return `<p class="note warn">You missed the document deadline${A.docsDue ? " (" + esc(A.docsDue) + ")" : ""}, so your scholarship slot was forfeited. Please contact the scholarship office.</p>`; if (!A?.docsDue) return ""; return lateDocs() && !allDocs(["submitted", "approved"])
  ? `<p class="note warn">The deadline (${esc(A.docsDue)}) has passed, so you can no longer upload documents. Please contact the scholarship office.</p>`
  : `<p class="note warn">Submit all documents on or before <b>${esc(A.docsDue)}</b>.</p>`; };
/* Exam schedule is chosen by the student: any weekday (no Saturday or Sunday), at least 3 days from today. */
const EXAM_TIMES = ["08:00", "09:00", "10:00", "13:00", "14:00", "15:00"];
const timeLabel = t => { if (!t) return ""; const [h, m] = String(t).split(":"); return `${+h % 12 || 12}:${m} ${+h < 12 ? "AM" : "PM"}`; };
const minExamDate = () => { const d = new Date(); d.setDate(d.getDate() + 3); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const isWeekend = iso => { const d = new Date(iso + "T00:00:00").getDay(); return d === 0 || d === 6; };
const SM_BRANCHES = ["SM City Lipa", "SM City Batangas", "SM City Calamba", "SM City Santa Rosa", "SM City San Pablo", "SM City Lucena", "SM City Dasmariñas", "SM City Bacoor", "SM City Trece Martires", "SM City Taytay", "SM City Sta. Mesa", "SM City Manila", "SM City North EDSA", "SM City Fairview", "SM City San Lazaro", "SM City Marikina", "SM City Masinag", "SM City Sucat", "SM City Bicutan", "SM City Southmall", "SM Megamall", "SM Mall of Asia", "SM Aura Premier", "SM City Valenzuela", "SM City Grand Central", "SM City San Mateo", "SM City Clark", "SM City Pampanga", "SM City Telabastagan", "SM City Baliwag", "SM City Tarlac", "SM City Cabanatuan", "SM City Olongapo Central", "SM City Rosales", "SM City Urdaneta Central", "SM City Baguio", "SM City Tuguegarao", "SM City Naga", "SM City Legazpi", "SM City Sorsogon", "SM City Iloilo", "SM City Bacolod", "SM City Cebu", "SM Seaside City Cebu", "SM City Consolacion", "SM City Tacloban", "SM City Davao", "SM Lanang Premier", "SM City General Santos", "SM City Cagayan de Oro", "SM CDO Downtown Premier", "SM City Butuan", "SM City Zamboanga", "SM City Puerto Princesa", "SM City Mindpro"];
const levelFields = () => `<label>Current level<select name="level" required><option value="">Choose…</option>${Object.entries(LEVELS).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label><label>How many years is your course? (not needed for Senior High School)<select name="courseYears"><option value="">Choose…</option>${[2, 3, 4, 5, 6].map(n => `<option value="${n}">${n} years</option>`).join("")}</select></label>`;
const schedFields = (v = {}) => `<label>Exam location (choose or type any SM branch)<input name="examLocation" list="smBranches" placeholder="Example: SM City Lipa" value="${esc(v.examLocation || "")}" required autocomplete="off"><datalist id="smBranches">${SM_BRANCHES.map(b => `<option value="${esc(b)}"></option>`).join("")}</datalist></label>`
  + `<label>Exam date (Monday to Friday only)<input name="examDate" type="date" min="${minExamDate()}" value="${esc(v.examDate || "")}" required></label><label>Exam time<select name="examTime" required><option value="">Choose a time</option>${EXAM_TIMES.map(t => `<option value="${t}" ${v.examTime === t ? "selected" : ""}>${timeLabel(t)}</option>`).join("")}</select></label>`;
const schedBad = f => !String(f.examLocation || "").trim() ? "Choose the SM branch where you will take the exam." : !/\bSM\b/i.test(f.examLocation) ? "The exam is held in an SM branch. Choose or type an SM branch." : !f.examDate || !f.examTime ? "Choose your exam date and time." : isWeekend(f.examDate) ? "The exam is not held on Saturday or Sunday. Choose a weekday." : f.examDate < minExamDate() ? "Choose a date at least 3 days from today." : "";
/* ---------- Exam slot capacity: SLOT_CAP students per date + time + SM branch. Keep in sync with firestore.rules. ---------- */
const SLOT_CAP = 30;
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const slotId = (d, t, l) => `${d}_${String(t).replace(":", "")}_${String(l).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
const slotCache = {};
let seatHeld = null;
async function loadSlots(d) {
  slotCache[d] = {};
  try { (await getDocs(query(collection(db, "examSlots"), where("date", "==", d)))).forEach(x => { slotCache[d][x.id] = x.data().count || 0; }); }
  catch (e) { console.warn("Slots not loaded:", e.code || e.message); }
}
/* Mark full times as disabled once the date and the branch are known. */
async function refreshTimes(form) {
  const d = form.elements.examDate?.value, l = (form.elements.examLocation?.value || "").trim(), sel = form.elements.examTime;
  if (!d || !l || !sel) return;
  if (!slotCache[d]) await loadSlots(d);
  for (const o of sel.options) {
    if (!o.value) continue;
    const n = slotCache[d][slotId(d, o.value, l)] || 0, full = n >= SLOT_CAP;
    o.disabled = full; o.textContent = timeLabel(o.value) + (full ? " (full)" : ` (${SLOT_CAP - n} seats left)`);
    if (full && sel.value === o.value) sel.value = "";
  }
}
document.addEventListener("input", e => { if (["examDate", "examLocation"].includes(e.target.name) && e.target.form) refreshTimes(e.target.form); });
document.addEventListener("focusin", e => { if (e.target.name === "examTime" && e.target.form) refreshTimes(e.target.form); });
async function claimSeat(f) {
  const ref = doc(db, "examSlots", slotId(f.examDate, f.examTime, f.examLocation));
  await runTransaction(db, async tx => {
    const s = await tx.get(ref), n = s.exists() ? s.data().count || 0 : 0;
    if (n >= SLOT_CAP) throw { message: "That exam slot is already full. Choose another time or branch." };
    if (s.exists()) tx.update(ref, { count: n + 1 }); else tx.set(ref, { date: f.examDate, time: f.examTime, location: String(f.examLocation).trim(), count: 1 });
  });
  delete slotCache[f.examDate];
}
async function releaseSeat(f) {
  if (!f?.examDate) return;
  const ref = doc(db, "examSlots", slotId(f.examDate, f.examTime, f.examLocation));
  try { await runTransaction(db, async tx => { const s = await tx.get(ref); if (s.exists() && (s.data().count || 0) > 0) tx.update(ref, { count: s.data().count - 1 }); }); delete slotCache[f.examDate]; }
  catch (e) { console.warn("Seat not released:", e.code || e.message); }
}
const mySlot = A => { const s = A?.schedule, f = A?.exam?.form || {}; return { examDate: s?.date || f.examDate, examTime: s?.time || f.examTime, examLocation: s?.location || f.examLocation }; };
/* Reschedule request on the approved schedule (max 2 approved moves, admin decides). */
const reschedUi = A => {
  const r = A.reschedule, left = 2 - (A.reschedCount || 0);
  if (r?.status === "pending") return `<p class="note warn">Reschedule requested: ${esc(r.examDate)} · ${esc(timeLabel(r.examTime))}, ${esc(r.examLocation)}. Waiting for the admin.</p>`;
  return (r?.status === "declined" ? `<p class="note">Your last reschedule request was declined${r.decision ? ": " + esc(r.decision) : ""}.</p>` : "")
    + (left > 0 && A.schedule.date > todayIso() && A.result?.status === "awaiting" ? `<button class="sm alt" data-resched="1">Request reschedule</button> <small>${left} request${left === 1 ? "" : "s"} left</small>` : "");
};
document.addEventListener("input", e => { if (e.target.name === "examDate") e.target.setCustomValidity(e.target.value && isWeekend(e.target.value) ? "Saturday and Sunday are not available." : ""); });
/* Submitted exam application: read-only. */
const lockedCard = (A, f) => `<section class="card"><div class="head"><h2>Your exam application</h2>${tag("Locked")}</div><p class="note">Submitted details cannot be edited. To correct a detail, send a change request from your Profile.</p><dl class="sum"><dt>Name</dt><dd>${esc(A.name)}</dd><dt>School</dt><dd>${esc(f.school)}</dd><dt>Strand</dt><dd>${esc(f.strand)}</dd><dt>First-choice course</dt><dd>${esc(f.course)}</dd><dt>Level</dt><dd>${esc(levelText(f) || "-")}</dd><dt>Scholarship coverage</dt><dd>${esc(durText(f) || "-")}</dd><dt>GWA</dt><dd>${esc(f.gwa)}%</dd><dt>Annual income</dt><dd>₱${(+f.income || 0).toLocaleString()}</dd><dt>Scholarship</dt><dd>${esc(f.schoName || "None chosen")}</dd><dt>Chosen exam schedule</dt><dd>${f.examDate ? esc(f.examDate) + " · " + esc(timeLabel(f.examTime)) : "-"}</dd><dt>Exam location</dt><dd>${esc(f.examLocation || "-")}</dd></dl></section>`;
const resultOut = () => a()?.result?.published ? a().result.status : null;

/* Scholarship rules: pass the exam first, and only ONE scholarship per student.
   Any scholarship application that is not rejected counts (pending or approved). */
const passedExam = () => resultOut() === "passed";
const payCard = () => !(S.pay || []).length ? "" : `<section class="card"><div class="head"><h2>Your payouts</h2></div>${S.pay.map(p => `<div class="row"><div><b>${peso(p.amount)} · ${esc(p.method)}</b><small>${esc(p.schoName)} · Ref ${esc(p.ref)} · ${esc(when(p.sentAt))}${p.note ? " · " + esc(p.note) : ""}</small></div><div>${tag(cap(p.status))} ${p.status === "sent" ? `<button class="sm" data-got="${esc(p.id)}">Confirm received</button>` : ""}</div></div>`).join("")}</section>`;
/* ---------- Semester renewal for scholars ---------- */
const RSTAT = { submitted: "Waiting for review", approved: "Renewed", probation: "Probation", ended: "Ended", returned: "Returned for correction" };
const renewalCard = () => {
  const sa = Object.values(S.sapps).find(m => ["approved", "ended", "completed"].includes(m.status));
  if (!sa) return "";
  if (sa.status === "completed") return `<section class="card"><div class="head"><h2>Scholarship</h2>${tag("Completed")}</div><p class="note good">You finished the course years covered by your scholarship. Congratulations!</p></section>`;
  if (sa.status === "ended") return `<section class="card"><div class="head"><h2>Scholarship</h2>${tag("Ended")}</div><p class="note warn">Your scholarship has ended${sa.reason ? ": " + esc(sa.reason) : ""}. Please contact the scholarship office if you have questions.</p></section>`;
  const first = firstRenewalTerm(S.app?.exam?.form, sa.createdAt?.seconds ? new Date(sa.createdAt.seconds * 1000) : null);
  if (curTerm().id < first) return `<section class="card"><div class="head"><h2>Semester renewal</h2>${tag("Scholar")}</div><p class="note">Congratulations, you are a scholar. You do not need to renew yet. Your first renewal opens in the <b>${esc(termLabel(first))}</b>. Send your grade report then to keep your scholarship.</p></section>`;
  const s = S.schos.find(x => x.id === sa.schoId), min = s ? tiersOf(s).t25 : 75, t = curTerm(), R = S.ren[sa.uid + "_" + t.id];
  const hist = Object.values(S.ren).sort((x, y) => y.term.localeCompare(x.term));
  return `<section class="card"><div class="head"><h2>Semester renewal</h2>${sa.probation ? tag("Probation") : tag("Scholar")}</div>
    <p class="note">To keep your scholarship, send your grade report every semester. Your GWA must be at least <b>${min}%</b> and you should not fail any subject.${sa.probation ? " You are on probation. If your GWA is below the minimum again, your scholarship ends." : " If your GWA is lower, or you fail a subject, you go on probation for one semester."} Failing <b>${MAX_FAILED_SUBJECTS} subjects in total</b> ends the scholarship. Failed subjects so far: <b>${sa.failedTotal || 0} of ${MAX_FAILED_SUBJECTS}</b>.</p>
    <p><b>${esc(t.label)}</b>: ${R ? esc(RSTAT[R.status] || R.status) : "Not yet submitted"}</p>
    ${R?.status === "returned" ? `<p class="note warn">${esc(R.note)}</p>` : ""}
    ${!R || R.status === "returned" ? `<form class="fm" id="rf"><label>GWA from your grade report (%)<input name="gwa" type="number" step="0.01" min="60" max="100" required></label><label>Subjects failed or with INC this semester (0 if none)<input name="failed" type="number" step="1" min="0" max="30" value="0" required></label><label>Grade report (PDF, JPG or PNG, up to 5 MB)<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" required></label><button class="btn" type="submit">Submit renewal</button></form>` : ""}
    ${hist.length ? `<dl class="sum">${hist.map(r => `<dt>${esc(r.termLabel)}</dt><dd>${esc(RSTAT[r.status] || r.status)}${r.verifiedGwa ? " · GWA " + esc(r.verifiedGwa) + "%" : ""}${r.verifiedFailed ? " · " + esc(r.verifiedFailed) + " failed" : ""}</dd>`).join("")}</dl>` : ""}</section>`;
};
const activeSapp = () => Object.values(S.sapps).find(m => m.status !== "rejected");
const chosenId = () => a()?.exam?.form?.schoId || "";
const chosen = () => S.schos.find(x => x.id === chosenId());
const chosenOpen = () => { const c = chosen(); return !!c && isOpen(c); };
/* The student may only apply for the scholarship chosen with the exam application, unless they do not qualify for it (or it is full). Then they can pick another one. */
const chosenBlocked = () => { const c = chosen(); if (!c) return false; const f = a()?.exam?.form || {}; return meets(c, { gwa: f.gwa, income: f.income }).length > 0 || slotsLeft(c) === 0; };
/* A scholar without bank details cannot receive a payout, so tell them where to add it. */
const needBank = () => !S.prof.bankName || !S.prof.accountNumber;
const bankBanner = () => Object.values(S.sapps).some(m => m.status === "approved") && needBank()
  ? `<section class="card cta"><div><h2>Add your bank account</h2><p>Your scholarship payouts are sent by bank transfer. Add your bank details in your Profile so you can receive them.</p></div><button class="btn" data-p="profile">Go to Profile</button></section>` : "";
const canApply = s => passedExam() && (activeSapp() ? activeSapp().schoId === s.id : (!chosenOpen() || chosenId() === s.id || chosenBlocked()));
const gateNote = () => {
  if (!passedExam()) {
    const res = resultOut();
    return `<p class="note">${res === "failed"
      ? "You did not pass the examination, so scholarship applications are not available."
      : a() ? "Scholarship applications open after you pass the exam."
      : "Apply for the scholarship exam first. Scholarship applications open after you pass it."}</p>`;
  }
  const cur = activeSapp();
  return cur
    ? `<p class="note">You already applied for ${esc(cur.schoName)}. Only one scholarship is allowed per student.</p>`
    : chosenOpen() ? `<p class="note">You passed the exam. You chose <b>${esc(chosen().name)}</b> when you applied for the exam, so that is the scholarship you can apply for.</p>` : `<p class="note">You passed the exam. You may apply for one scholarship.</p>`;
};
const docsList = () => S.set.docs;
const CH = [["name", "Full name"], ["phone", "Mobile number"], ["address", "Home address"], ["school", "School"], ["strand", "Strand / track"], ["course", "Intended course"], ["gwa", "GWA (%)"]];
const NEED = new Set(["name", "school", "strand", "course", "gwa"]);
const PROOF = { name: "a valid ID or birth certificate showing the new name", school: "a certificate of enrollment or school ID", strand: "a report card or certificate showing the strand", course: "a certificate of enrollment showing the course", gwa: "your latest grade report showing the new GWA" };
const CHECK = {
  name: v => v.split(/\s+/).length >= 2 || "Enter your first and last name.",
  phone: v => /^(09|\+639)\d{9}$/.test(v.replace(/\s|-/g, "")) || "Use a Philippine mobile number, like 09123456789.",
  address: v => v.length >= 10 || "Enter your complete address.",
  school: v => v.length >= 3 || "Enter the school name.",
  strand: v => v.length >= 2 || "Enter your strand or track.",
  course: v => v.length >= 3 || "Enter the course.",
  gwa: v => (v !== "" && Number.isFinite(+v) && +v >= 60 && +v <= 100) || "Enter a GWA between 60 and 100."
};

/* Pop-ups: exam passed, and the newest announcement. Each is shown once per device. */
async function popups() {
  const key = "avz_pop_" + S.u.uid; let seen = {};
  try { seen = JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { /* ignore */ }
  const mark = id => { seen[id] = 1; localStorage.setItem(key, JSON.stringify(seen)); };
  const A0 = a();
  if (resultOut() === "passed" && A0?.docsDueAt?.toDate && !A0.docsForfeited && !allDocs(["submitted", "approved"])) {
    const days = Math.ceil((A0.docsDueAt.toDate() - new Date()) / 864e5), rk = "avz_rem_" + S.u.uid + "_" + todayIso();
    if (days >= 0 && days <= 3 && !localStorage.getItem(rk)) {
      localStorage.setItem(rk, "1");
      const m = days === 0 ? "Today is the last day to submit your documents." : `${days} day${days === 1 ? "" : "s"} left to submit your documents (deadline ${A0.docsDue}).`;
      notify("Reminder: " + m).catch(console.warn);
      await ask("Document deadline", [], "", `<p class="note warn">${esc(m)} Go to the <b>Documents</b> section.</p>`);
    }
  }
  if (resultOut() === "passed" && !seen.passed) {
    mark("passed");
    await ask("Congratulations, you passed!", [], "", `<p class="note good">Your exam result is out. You can now upload your documents in the <b>Documents</b> section.${a()?.docsDue ? ` Submit them on or before <b>${esc(a().docsDue)}</b>.` : ""} Once the admin verifies them, you become a scholar automatically if you qualify.</p>`);
  }
  const sch = activeSapp();
  if (sch && sch.status === "approved" && !seen["scholar_" + sch.schoId]) {
    mark("scholar_" + sch.schoId);
    await ask("You are now a scholar!", [], "", `<p class="note good">You passed the exam and qualified for <b>${esc(sch.schoName)}</b> (${esc(coverFull(S.schos.find(x => x.id === sch.schoId), sch.form?.coverage || 0))}). Your documents were verified. Add your bank account in <b>Profile</b> to receive your payouts.</p>`);
  }
  const pn = (S.pay || [])[0];
  if (pn && pn.status === "sent" && !seen["pay_" + pn.id]) {
    mark("pay_" + pn.id);
    await ask("Your payout was sent", [], "", `<p class="note good">${esc(peso(pn.amount))} was sent via ${esc(pn.method)}. Reference: ${esc(pn.ref)}.</p><p>Please press <b>Confirm received</b> on your Home page once the money arrives.</p>`);
  }
  const l = S.ann[0];
  if (l) { const id = "a" + (l.ts?.seconds || l.title); if (!seen[id]) { mark(id); await ask(l.title, [], "", `<p>${esc(l.body)}</p><small>${esc(when(l.ts))}</small>`); } }
}

const setAvatar = () => {
  const av = document.querySelector(".top .avatar");
  if (av && S.photoUrl && !av.dataset.photo) { av.dataset.photo = "1"; av.textContent = ""; av.style.cssText += `;background:center/cover url("${S.photoUrl}")`; }
};
{ const box = document.querySelector(".user"); if (box) new MutationObserver(setAvatar).observe(box, { childList: true }); }
const allDocs = st => docsList().length && docsList().every((_, i) => st.includes(S.docs["d" + i]?.status));

function steps() {
  const A = a(), x = A?.exam?.status, res = resultOut();
  return [
    ["Application submitted", !!A, A ? "Submitted" : "Fill in the form in Apply for Exam."],
    ["Admin review", x === "approved", x === "rejected" ? "Rejected: " + A.exam.reason : x === "approved" ? "Approved" : A ? "Pending review" : "Waiting for your application"],
    ["Exam schedule", !!A?.schedule?.published, A?.schedule?.published ? `${A.schedule.date} ${timeLabel(A.schedule.time)}` : A?.exam?.form?.examDate ? `Your chosen date: ${A.exam.form.examDate} ${timeLabel(A.exam.form.examTime)} · ${A.exam.form.examLocation || ""} (confirmed when approved)` : "Not yet published"],
    ["Exam result", !!res, res ? (res === "passed" ? "Passed" : "Did not pass") : "Awaiting result"],
    ["Documents submitted", res === "passed" && allDocs(["submitted", "approved"]), res === "passed" ? "Upload all required documents" + (A?.docsDue ? " by " + A.docsDue : "") : "Opens after you pass"],
    ["Documents verified", res === "passed" && allDocs(["approved"]), "Checked by the admin. You become a scholar automatically if you qualify."]
  ];
}
const stage = () => { const s = steps(), i = s.findIndex(x => !x[1]); return i < 0 ? "Complete" : s[i][0]; };

const list = arr => `<ul class="plain">${arr.map(i => `<li>${esc(i)}</li>`).join("")}</ul>`;
const NOTE = `<p class="note">Supplied project information. Verify against the latest official SM Foundation guidelines before applying.</p>`;

const pages = {
  home() {
    const l = S.ann[0], A = a();
    return `<section class="banner"><div><h1>Welcome, ${esc((S.prof.name || "Student").split(" ")[0])}</h1><p>Track your scholarship application in one place.</p></div></section>
    ${bankBanner()}
    ${A ? "" : `<section class="card cta"><div><h2>Apply for the scholarship exam</h2><p>Submit your application, then wait for the admin to approve it.</p></div><button class="btn" data-p="apply">Apply now</button></section>`}<div class="grid2"><section class="card"><div class="head"><h2>Application summary</h2></div>
      <div class="row"><div><b>Current stage</b><small>${esc(stage())}</small></div></div>
      <div class="row"><div><b>Application ID</b><small>${esc(A?.appId || "Not submitted yet")}</small></div></div>
      <p><button class="btn" data-p="apply">${A ? "View application status" : "Apply for exam"}</button></p></section>
    <section class="card"><div class="head"><h2>Latest announcement</h2></div>${l ? `<b>${esc(l.title)}</b><p style="font-size:.85rem">${esc(l.body)}</p><small>${when(l.ts)}</small>` : `<p class="empty">No announcements yet.</p>`}</section></div>${payCard()}`;
  },
  scholarship() {
    return bankBanner() + renewalCard() + `<section class="card"><div class="head"><h2>SM Foundation College Scholarship Program</h2></div>${NOTE}</section>
    <div class="grid2"><section class="card"><div class="head"><h2>Benefits</h2></div>${list(S.set.benefits)}</section>
    <section class="card"><div class="head"><h2>Priority courses</h2></div>${list(S.set.courses)}</section>
    <section class="card"><div class="head"><h2>Basic qualifications</h2></div>${list(S.set.quals)}</section>
    <section class="card"><div class="head"><h2>Required documents</h2></div>${list(docsList())}<p class="note">Admin-confirmed list; opens only after you pass the exam.</p></section></div>
    <div class="grid2"><section class="card"><div class="head"><h2>How to apply</h2></div><p style="font-size:.85rem;line-height:1.7">${esc(S.set.instructions)}</p></section>
    <section class="card"><div class="head"><h2>Deadlines</h2></div><p style="font-size:.85rem;line-height:1.7">${esc(S.set.deadlines)}</p></section></div>`;
  },
  browse() {
    const list = S.schos.filter(s => isOpen(s) || S.sapps[s.id]);
    return `<section class="card"><div class="head"><h2>Available scholarships</h2></div><p class="note">Choose a scholarship, check the requirements, then apply. An admin will review your application and notify you.</p>${gateNote()}</section>` +
      `<section class="card"><div class="tools"><input id="sq" type="search" placeholder="Search scholarships" aria-label="Search scholarships"><select id="sf" aria-label="Filter"><option value="all">All</option><option value="open">Open only</option><option value="ok">I qualify</option></select></div><p class="empty" id="snone" hidden>No scholarships match your search.</p></section>` +
      (list.length ? list.map(s => {
        const m = S.sapps[s.id], open = isOpen(s);
        const mine = S.prof.gwaVerified ? coverage(s, S.prof.gwa) : 0;
        return `<section class="card sch" data-q="${esc((s.name + " " + s.provider + " " + s.description).toLowerCase())}" data-open="${open ? 1 : 0}" data-ok="${mine ? 1 : 0}"><div class="head"><h2><span class="hico">${icon("scholarship", 20)}</span>${esc(s.name)}</h2>${m ? tag(cap(m.status)) : tag(open ? "Open" : "Closed")}</div>
        <small>${esc(s.provider)}</small><p style="font-size:.85rem;line-height:1.7">${esc(s.description)}</p>
        <div class="row"><div><b>Requirements</b><small>${esc(reqText(s))}</small></div></div>
        <div class="row"><div><b>Your coverage</b><small>${S.prof.gwaVerified ? esc(coverFull(s, mine)) + " (based on your verified GWA of " + esc(S.prof.gwa) + "%)" : "Shown after your GWA is verified"}</small></div></div>
        <div class="row"><div><b>Deadline</b><small>${s.deadline ? esc(s.deadline) : "No deadline"}${s.slots ? " · " + slotsLeft(s) + " of " + s.slots + " slots left" : ""}</small></div></div>
        ${m ? (m.status === "rejected" && m.reason ? `<p class="note">Reason: ${esc(m.reason)}</p>` : m.status === "approved" ? `<p class="note">Congratulations! You were approved for this scholarship.</p>` : `<p class="note">Your application is pending review.</p>`) : open && canApply(s) ? `<p><button class="btn" data-sa="${esc(s.id)}">Apply</button></p>` : ""}</section>`;
      }).join("") : `<section class="card"><p class="empty">No scholarships are open right now.</p></section>`);
  },
  announcements() {
    return `<section class="card">${S.ann.length ? S.ann.map(n => `<div class="row"><div><b>${esc(n.title)}</b><small>${esc(n.body)}</small></div><small>${when(n.ts)}</small></div>`).join("") : `<p class="empty">No announcements yet.</p>`}</section>`;
  },
  apply() {
    const A = a(), s = steps(), cur = s.findIndex(x => !x[1]), X = A?.exam, f = X?.form || {}, lab = { pending: "Pending", approved: "Approved", rejected: "Rejected" };
    const prog = `<section class="card"><div class="head"><h2>Progress</h2>${A ? tag(lab[X.status]) : ""}</div><ol class="steps">${s.map((x, i) => `<li class="${x[1] ? "done" : i === cur ? "now" : ""}"><i>${x[1] ? "✓" : i + 1}</i><div><b>${x[0]}</b><small>${esc(x[2])}</small></div></li>`).join("")}</ol></section>`;
    if (!A) return `<section class="card"><div class="head"><h2>Exam application</h2></div><form class="fm" id="ef">
      <label>Full name<input name="name" required readonly value="${esc(S.prof.name)}"></label>
      <label>Mobile number<input name="phone" type="tel" required readonly value="${esc(S.prof.phone)}"></label>
      <label>Senior high school<input name="school" required readonly value="${esc(S.prof.school)}"></label>
      <label>Strand / track<input name="strand" required readonly value="${esc(S.prof.strand)}"></label>
      <label>Grade 12 1st-semester GWA (%)<input name="gwa" type="number" step="0.01" min="0" max="100" required value="${esc(S.prof.gwa ?? "")}" readonly></label>
      <label>Annual household income (₱)<input name="income" type="number" min="0" required value="${esc(S.prof.income ?? "")}" readonly></label>
      <label>First-choice course<input name="course" required readonly value="${esc(S.prof.course)}"></label>
      ${(() => { const open = S.schos.filter(isOpen); return open.length ? `<label>Scholarship you are applying for<select name="schoId" required><option value="">Choose a scholarship</option>${open.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${S.prof.gwaVerified ? " · you would get " + esc(coverFull(s, coverage(s, S.prof.gwa))) : ""}</option>`).join("")}</select></label>` : `<p class="note">No scholarships are open right now. You can still apply for the exam.</p>`; })()}
      ${S.prof.level ? "" : levelFields()}
      ${schedFields()}
      <label class="chk"><input type="checkbox" name="cit" required> I am a Filipino citizen and the information above is true.</label>
      <button class="btn" type="submit">Submit application</button></form></section>`;
    let h = prog + lockedCard(A, f);
    h += `<p class="note">Exam attempt ${examTry()} of ${maxExam()} · Application ID ${esc(A.appId)}${f.schoName ? " · Scholarship: " + esc(f.schoName) : ""}</p>`;
    if (X.status === "rejected") {
      const n = appTry(), left = MAX_APP - n;
      h += `<section class="card"><div class="head"><h2>Application rejected</h2></div><p class="note">Reason: ${esc(X.reason)}</p>`
        + (left > 0 ? `<p class="note warn">Application attempt ${n} of ${MAX_APP}. You have ${left} attempt${left === 1 ? "" : "s"} left. If the reason is about your details, check your Profile first.</p><button class="btn" data-reapply="1">Fix and resubmit</button>`
                    : `<p class="note">You used all ${MAX_APP} application attempts. Please contact the scholarship office.</p>`) + `</section>`;
    }
    if (X.status === "approved" && A.schedule?.published) { const c = A.schedule; h += `<section class="card"><div class="head"><h2>Your exam schedule</h2></div><div class="row"><div><b>${esc(c.date)} · ${esc(timeLabel(c.time))}</b><small>${esc(c.location)}</small></div></div><p style="font-size:.85rem">${esc(c.notes)}</p>${reschedUi(A)}</section>`; }
    if (resultOut() === "passed") {
      h += `<section class="card"><div class="head"><h2>Exam result</h2></div><p class="note good">You passed the exam. Submit your documents in the Documents section${A.docsDue ? " on or before <b>" + esc(A.docsDue) + "</b>" : ""}.</p><button class="btn" data-p="documents">Go to Documents</button></section>`;
    }
    if (resultOut() === "failed") {
      const n = examTry(), left = maxExam() - n;
      h += `<section class="card"><div class="head"><h2>Exam result</h2></div><p class="note">You did not pass the examination, so document submission is not available.</p>`
        + (left > 0 ? `<p class="note warn">This was attempt ${n} of ${maxExam()}. You have ${left} attempt${left === 1 ? "" : "s"} left.</p><button class="btn" data-retake="1">Apply to retake the exam</button>`
                    : `<p class="note">You used all ${maxExam()} exam attempts. Please contact the scholarship office if you think this is a mistake.</p>`) + `</section>`;
    }
    if ((A.pastAttempts || []).length) h += `<p class="note">Previous attempts: ${A.pastAttempts.map(p => "#" + p.n + " " + esc(p.result) + (p.date ? " (" + esc(p.date) + ")" : "")).join(", ")}</p>`;
    return h;
  },
  documents() {
    const A = a(), res = resultOut();
    if (res !== "passed") return `<section class="card"><div class="head"><h2>Documents</h2></div><p class="note">${res === "failed" ? "You did not pass the examination, so document submission is not available." : A ? "Document submission opens after you pass the exam." : "Apply for the scholarship exam first. Document submission opens after you pass it."}</p></section>`;
    return `<section class="card"><div class="head"><h2>Documents</h2></div><p class="note">Accepted: PDF, JPG or PNG, up to 5 MB each.</p>${deadlineNote()}${docsList().map((n, i) => {
        const d = S.docs["d" + i], st = d?.status, redo = (!d || st === "rejected" || st === "correction") && !lateDocs();
        return `<div class="row"><div><b>${esc(n)}</b><small>${st === "rejected" || st === "correction" ? "Reason: " + esc(d.reason) : d ? "Uploaded" : "Not uploaded"}</small></div>${tag(d ? (st === "correction" ? "Correction" : st[0].toUpperCase() + st.slice(1)) : "Not started")}${redo ? `<input type="file" data-k="${i}" accept=".pdf,.jpg,.jpeg,.png">` : ""}</div>`;
      }).join("")}</section>`;
  },
  profile() {
    const p = S.prof, f = (k, l, t = "text") => `<label>${l}<input name="${k}" type="${t}" value="${esc(p[k])}" required></label>`;
    const pendG = S.chg.find(c => c.field === "gwa" && c.status === "pending");
    return `<section class="card"><div class="head"><h2>Profile photo</h2></div><div class="pp"><div class="pp-img">${S.photoUrl ? `<img src="${esc(S.photoUrl)}" alt="Your profile photo">` : esc((p.name || "S")[0].toUpperCase())}</div>
      <div><label class="btn alt pick">${S.photoUrl ? "Change photo" : "Upload photo"}<input type="file" id="photo" accept=".jpg,.jpeg,.png" hidden></label><br><small>JPG or PNG, up to 5 MB.</small></div></div></section>
    <section class="card"><div class="head"><h2>Your details</h2></div>${S.profEdit ? `<form class="fm" id="pf"><label>Email<input value="${esc(p.email)}" disabled></label>${f("name", "Full name")}${f("phone", "Mobile number", "tel")}${f("address", "Home address")}${f("school", "School")}${f("strand", "Strand / track")}${f("course", "Intended course")}<button class="btn" type="submit">Save profile</button> <button class="btn alt" type="button" data-prof-cancel="1">Cancel</button></form>` : `<dl class="sum"><dt>Email</dt><dd>${esc(p.email)}</dd><dt>Full name</dt><dd>${esc(p.name)}</dd><dt>Mobile number</dt><dd>${esc(p.phone)}</dd><dt>Home address</dt><dd>${esc(p.address)}</dd><dt>School</dt><dd>${esc(p.school)}</dd><dt>Strand / track</dt><dd>${esc(p.strand)}</dd><dt>Intended course</dt><dd>${esc(p.course)}</dd></dl><p class="note">Your details are locked so they cannot be changed by mistake.</p><button class="btn alt" type="button" data-prof-edit="1">Edit details</button>`}</section>
    <section class="card"><div class="head"><h2>Education level</h2></div><dl class="sum"><dt>Current level</dt><dd>${esc(levelText(p) || "Not set yet")}</dd><dt>Scholarship coverage</dt><dd>${esc(durText(p) || "Not set yet")}</dd></dl><p class="note">This is set when you apply for the exam. To correct it, contact the scholarship office.</p></section>
    <section class="card"><div class="head"><h2>Bank account for payouts</h2></div><p class="note">Scholarship payouts are sent by bank transfer to this account. The account name should be yours or your parent or guardian's.</p>
      ${(p.bankName && p.accountNumber && !S.bankEdit) ? `<dl class="sum"><dt>Bank</dt><dd>${esc(p.bankName)}</dd><dt>Account name</dt><dd>${esc(p.accountName)}</dd><dt>Account number</dt><dd>•••• ${esc(String(p.accountNumber).slice(-4))}</dd></dl><p class="note">Your bank details are locked so they cannot be changed by mistake.</p><button class="btn alt" type="button" data-bank-edit="1">Edit bank details</button>` : `<form class="fm" id="bf"><label>Bank<input name="bankName" value="${esc(p.bankName)}" placeholder="Example: BDO, BPI, Landbank" maxlength="60" required></label><label>Account name<input name="accountName" value="${esc(p.accountName)}" maxlength="80" required></label><label>Account number<input name="accountNumber" value="${esc(p.accountNumber)}" inputmode="numeric" pattern="[0-9]{8,20}" title="8 to 20 digits" autocomplete="off" required></label><label>Confirm account number<input name="accountNumber2" value="${esc(p.accountNumber)}" inputmode="numeric" pattern="[0-9]{8,20}" title="Type the same account number again" autocomplete="off" required></label><button class="btn" type="submit">Save bank details</button>${p.bankName ? ` <button class="btn alt" type="button" data-bank-cancel="1">Cancel</button>` : ""}</form>`}</section>
    <section class="card"><div class="head"><h2>Verified GWA</h2></div><p class="note">Your GWA was checked against your grade report, so it can only be changed with new proof. An admin reviews the request.</p>
      <div class="row"><div><b>GWA</b><small>${p.gwa != null ? esc(p.gwa) + "%" : "-"}</small></div>${pendG ? tag("Pending") : `<button class="sm alt" data-chg="gwa">Request change</button>`}</div></section>
    ${S.chg.length ? `<section class="card"><div class="head"><h2>Your GWA change requests</h2></div>${S.chg.map(c => `<div class="row"><div><b>${esc(c.label)}</b><small>${esc(c.oldValue)} → ${esc(c.newValue)}${c.decision ? " · " + esc(c.decision) : ""}</small></div>${tag(cap(c.status))}</div>`).join("")}</section>` : ""}`;
  },
};

function render() {
  $("ptitle").textContent = TITLES[page];
  $("nav").innerHTML = navHtml();
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("on", b.dataset.p === page));
  $("view").innerHTML = pages[page]();
  setAvatar();
}
const go = p => { page = p; render(); scrollTo(0, 0); };
document.addEventListener("avz:go", e => { if (TITLES[e.detail]) go(e.detail); });
const reload = async () => { await load(); render(); };

const filterCards = () => {
  const q = ($("sq")?.value || "").toLowerCase().trim(), f = $("sf")?.value || "all"; let n = 0;
  document.querySelectorAll(".sch").forEach(c => {
    const show = (!q || c.dataset.q.includes(q)) && (f === "all" || (f === "open" && c.dataset.open === "1") || (f === "ok" && c.dataset.ok === "1"));
    c.hidden = !show; if (show) n++;
  });
  const none = $("snone"); if (none) none.hidden = n > 0;
};
document.addEventListener("input", e => { if (e.target.id === "sq") filterCards(); });
document.addEventListener("change", e => { if (e.target.id === "sf") filterCards(); });

document.addEventListener("click", async e => {
  const sa = e.target.closest("[data-sa]");
  if (sa) {
    const s = S.schos.find(x => x.id === sa.dataset.sa);
    if (!s || S.sapps[s.id]) return;
    if (!passedExam()) { toast("Pass the scholarship exam first."); return; }
    const cur = activeSapp();
    if (!cur && !canApply(s)) { toast("You chose " + (chosen()?.name || "another scholarship") + " when you applied for the exam."); return; }
    if (cur && cur.schoId !== s.id) { toast("You already applied for " + cur.schoName + ". Only one scholarship is allowed."); return; }
    if (!profDone()) { toast("Complete your profile first."); go("profile"); return; }
    if (!S.prof.gwaVerified || S.prof.gwa == null) { toast("Your GWA has not been verified yet."); return; }
    const f = { gwa: +S.prof.gwa, income: +S.prof.income || 0, course: S.prof.course || "", school: S.prof.school || "", coverage: coverage(s, S.prof.gwa) };
    const miss = meets(s, f);
    const summary = `<dl class="sum"><dt>Scholarship</dt><dd>${esc(s.name)}</dd><dt>Verified GWA</dt><dd>${esc(f.gwa)}%</dd><dt>You would receive</dt><dd>${esc(coverFull(s, f.coverage))}</dd><dt>Household income</dt><dd>₱${f.income.toLocaleString()}</dd><dt>Course</dt><dd>${esc(f.course)}</dd></dl>`
      + (miss.length ? `<p class="note warn">You do not meet: ${esc(miss.join("; "))}. You can still submit, and an admin makes the final decision.</p>` : `<p class="note good">You meet the listed requirements.</p>`)
      + `<label class="chk"><input type="checkbox" required> I confirm these details are true and I understand that false information can disqualify me.</label>`;
    if (!await ask("Are you sure you want to submit this application?", [], "Yes, submit", summary)) return;
    try {
      await setDoc(doc(db, "scholarshipApps", `${S.u.uid}_${s.id}`), {
        uid: S.u.uid, schoId: s.id, schoName: s.name, name: S.prof.name, email: S.prof.email, form: f,
        status: "pending", reason: "", createdAt: serverTimestamp(),
        history: [entry("student", "Applied for " + s.name)]
      });
      aud({ action: "scholarship_app.submitted", targetType: "scholarshipApp", targetId: `${S.u.uid}_${s.id}`, summary: "Applied for " + s.name, after: f });
      await notify(`Your application for ${s.name} was submitted and is pending review.`);
      await reload(); toast("Application submitted. Status: Pending.");
    } catch (err) { console.error(err); toast("Failed: " + (err.code || err.message)); }
    return;
  }
  const t = e.target.closest("[data-p]");
  if (t) { e.preventDefault(); go(t.dataset.p); }
  if (e.target.closest("#bell")) {
    const items = [...S.notes.map(n => [n.ts, n.text]), ...S.ann.slice(0, 5).map(n => [n.ts, "Announcement: " + n.title])].sort((x, y) => (y[0]?.seconds || 0) - (x[0]?.seconds || 0));
    localStorage.setItem("avz_seen_" + S.u.uid, Date.now()); $("dot").hidden = true;
    ask("Notifications", [], "", items.length ? `<ul class="plain">${items.map(i => `<li>${esc(i[1])}<br><small>${when(i[0])}</small></li>`).join("")}</ul>` : `<p class="empty">Nothing yet.</p>`);
  }
});

document.addEventListener("submit", async e => {
  if (e.target.id !== "pf" && e.target.id !== "ef") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector("button");
  btn.disabled = true;
  try {
    if (e.target.id === "pf") {
      const keys = ["name", "phone", "address", "school", "strand", "course"], ch = [], label = k => CH.find(x => x[0] === k)[1];
      for (const k of keys) {
        const v = String(f[k] ?? "").trim(), bad = CHECK[k](v);
        if (bad !== true) throw { message: bad };
        if (v !== String(S.prof[k] ?? "").trim()) ch.push([k, v]);
      }
      if (!ch.length) { toast("No changes to save."); btn.disabled = false; return; }
      const list = `<ul class="plain">${ch.map(([k, v]) => `<li><b>${esc(label(k))}</b>: ${esc(S.prof[k] || "none")} → ${esc(v)}</li>`).join("")}</ul>`;
      if (!await ask("Are you sure you want to save these changes?", [], "Yes, save", list)) { btn.disabled = false; return; }
      await updateDoc(doc(db, "users", S.u.uid), Object.fromEntries(ch));
      aud({ action: "profile.updated", targetType: "user", targetId: S.u.uid, summary: "Updated " + ch.map(([k]) => label(k)).join(", "), before: Object.fromEntries(ch.map(([k]) => [k, S.prof[k] || ""])), after: Object.fromEntries(ch) });
      S.profEdit = false; await reload(); toast("Profile saved.");
    }
    if (e.target.id === "ef") {
      const P = S.prof, sch = S.schos.find(x => x.id === f.schoId);
      if (S.schos.some(isOpen) && !sch) throw { message: "Choose the scholarship you are applying for." };
      const badSched = schedBad(f); if (badSched) throw { message: badSched };
      if (!await ask("Are you sure you want to submit your exam application?", [], "Yes, submit", `<dl class="sum"><dt>Name</dt><dd>${esc(P.name)}</dd><dt>Scholarship</dt><dd>${esc(sch?.name || "None chosen")}</dd><dt>Exam schedule</dt><dd>${esc(f.examDate)} · ${esc(timeLabel(f.examTime))}</dd><dt>Location</dt><dd>${esc(f.examLocation)}</dd></dl><p class="note">Your details cannot be edited after you submit. Then wait for the admin.</p>`)) { btn.disabled = false; return; }
      const gwa = S.prof.gwaVerified ? +S.prof.gwa : +f.gwa, income = S.prof.gwaVerified ? +S.prof.income : +f.income;
      if (!(gwa >= 0 && gwa <= 100) || !(income >= 0)) throw { message: "Check your GWA and income values." };
      let lv = { level: P.level || "", courseYears: P.courseYears || "", levelSY: P.levelSY || null };
      if (!P.level) {
        if (!f.level) throw { message: "Choose your current level." };
        if (yearNo(f.level)) {
          if (!f.courseYears) throw { message: "Choose how many years your course is." };
          if (+f.courseYears < yearNo(f.level)) throw { message: "Your course cannot be shorter than your current year." };
        }
        lv = { level: f.level, courseYears: yearNo(f.level) ? +f.courseYears : "", levelSY: syStart() };
      }
      await claimSeat(f); seatHeld = f;
      if (!P.level) { await updateDoc(doc(db, "users", S.u.uid), lv); S.prof = { ...S.prof, ...lv }; }
      const appId = "AVZ-" + new Date().getFullYear() + "-" + S.u.uid.slice(0, 6).toUpperCase();
      await setDoc(doc(db, "applications", S.u.uid), {
        uid: S.u.uid, appId, name: P.name, email: S.prof.email, createdAt: serverTimestamp(),
        exam: { status: "pending", reason: "", form: { school: P.school, strand: P.strand, gwa, income, course: P.course, level: lv.level, courseYears: lv.courseYears, levelSY: lv.levelSY, examDate: f.examDate, examTime: f.examTime, examLocation: f.examLocation.trim(), schoId: sch?.id || "", schoName: sch?.name || "" } },
        seat: true, schedule: null, result: { status: "awaiting", published: false }, final: { decision: "pending", published: false },
        history: [entry("student", "Submitted examination application")]
      });
      seatHeld = null;
      aud({ action: "exam_app.submitted", targetType: "application", targetId: S.u.uid, summary: "Submitted examination application", after: { school: P.school, course: P.course, gwa, income, scholarship: sch?.name || "" } });
      await notify("Your examination application was submitted and is pending review.");
      await reload(); toast("Application submitted. Status: Pending Review.");
    }
  } catch (err) { console.error(err); if (seatHeld) { await releaseSeat(seatHeld); seatHeld = null; } toast("Failed: " + (err.message || err.code)); btn.disabled = false; }
});

document.addEventListener("change", async e => {
  const inp = e.target.closest("input[type=file][data-k]");
  if (!inp || !inp.files[0]) return;
  if (lateDocs()) { toast("The deadline for documents has passed. Please contact the scholarship office."); inp.value = ""; return; }
  const file = inp.files[0], k = inp.dataset.k, ext = extOf(file);
  const bad = await checkFile(file);
  if (bad) { toast(bad); inp.value = ""; return; }
  inp.disabled = true; toast("Uploading…");
  try {
    const path = `${S.u.uid}/d${k}-${Date.now()}.${ext}`;
    await uploadPrivate(path, file);
    await setDoc(doc(db, "documents", `${S.u.uid}_d${k}`), { uid: S.u.uid, key: "d" + k, name: docsList()[k], path, fileName: file.name, status: "submitted", reason: "", ts: serverTimestamp() });
    aud({ action: "document.uploaded", targetType: "document", targetId: `${S.u.uid}_d${k}`, summary: `Uploaded ${docsList()[k]}`, after: { fileName: file.name } });
    await notify(`Document submitted: ${docsList()[k]}`);
    await reload(); toast("Upload successful. Waiting for review.");
  } catch (err) { console.error(err); toast("Upload failed: " + (err.code || err.message)); inp.disabled = false; }
});

/* ---------- Profile: change requests (need admin approval) and photo ---------- */
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-chg]"); if (!b) return;
  const k = b.dataset.chg, def = CH.find(x => x[0] === k), cur = S.prof[k], need = NEED.has(k);
  const r = await ask("Request change: " + def[1], [], "Send request", `<p class="note">Current value: <b>${esc(cur ?? "-")}</b>. It stays until an admin approves your request.</p>
    <label>New value<input name="v" required></label>
    <label>Reason for the change<textarea name="why" rows="3" required></textarea></label>
    <label>Proof ${need ? "(required)" : "(optional)"}${need ? ": " + esc(PROOF[k]) : ""}<input type="file" name="proof" accept=".pdf,.jpg,.jpeg,.png" ${need ? "required" : ""}></label>`);
  if (!r) return;
  const v = String(r.v).trim(), bad = CHECK[k](v);
  if (bad !== true) { toast(bad); return; }
  if (String(cur ?? "").trim().toLowerCase() === v.toLowerCase()) { toast("That is already your current value."); return; }
  const file = r.proof && r.proof.size ? r.proof : null;
  if (need && !file) { toast("Proof is required for this change."); return; }
  try {
    let files = [];
    if (file) {
      const why = await checkFile(file); if (why) { toast(why); return; }
      const path = `${S.u.uid}/changes/${k}-${Date.now()}.${extOf(file)}`;
      await uploadPrivate(path, file); files = [{ label: "Proof", path, name: file.name }];
    }
    const ref = await addDoc(collection(db, "changeRequests"), { uid: S.u.uid, email: S.prof.email, name: S.prof.name, field: k, label: def[1], oldValue: String(cur ?? ""), newValue: v, reason: String(r.why).trim(), files, status: "pending", decision: "", createdAt: serverTimestamp() });
    aud({ action: "profile_change.submitted", targetType: "changeRequest", targetId: ref.id, summary: `Requested change of ${def[1]}`, before: { [k]: String(cur ?? "") }, after: { [k]: v } });
    await notify(`Your request to change ${def[1]} was sent for admin review.`);
    await reload(); toast("Request sent. An admin will review it.");
  } catch (err) { console.error(err); toast("Failed: " + (err.code || err.message)); }
});

document.addEventListener("change", async e => {
  if (e.target.id !== "photo" || !e.target.files[0]) return;
  const file = e.target.files[0], ext = extOf(file); e.target.value = "";
  if (!["jpg", "jpeg", "png"].includes(ext)) { toast("Use a JPG or PNG photo."); return; }
  const bad = await checkFile(file); if (bad) { toast(bad); return; }
  try {
    const path = `${S.u.uid}/avatar/photo-${Date.now()}.${ext}`;
    await uploadPrivate(path, file);
    await updateDoc(doc(db, "users", S.u.uid), { photoPath: path });
    aud({ action: "profile.photo_changed", targetType: "user", targetId: S.u.uid, summary: "Changed profile photo" });
    document.querySelector(".top .avatar")?.removeAttribute("data-photo");
    await reload(); toast("Photo updated.");
  } catch (err) { console.error(err); toast("Failed: " + (err.code || err.message)); }
});


/* ---------- Exam retake: one more application after a failed result (limit: maxExam()) ---------- */
document.addEventListener("click", async e => {
  if (!e.target.closest("[data-retake]")) return;
  const A = a(), n = examTry();
  if (!A || resultOut() !== "failed" || n >= maxExam()) return;
  const sure = await ask("Retake the exam?", [], "Yes, apply again", `<p class="note warn">This is attempt ${n + 1} of ${maxExam()}${n + 1 >= maxExam() ? ", your last one" : ""}. Choose your new exam date. An admin has to approve it again.</p>${schedFields()}`);
  if (!sure) return;
  const badS = schedBad(sure); if (badS) { toast(badS); return; }
  let held = false;
  try {
    await claimSeat(sure); held = true;
    await updateDoc(doc(db, "applications", S.u.uid), {
      seat: true, examAttempt: n + 1,
      pastAttempts: arrayUnion({ n, result: "failed", date: A.schedule?.date || "", at: Date.now() }),
      exam: { status: "pending", reason: "", form: { ...A.exam.form, examDate: sure.examDate, examTime: sure.examTime, examLocation: sure.examLocation.trim() } },
      schedule: null,
      result: { status: "awaiting", published: false },
      history: arrayUnion(entry("student", `Applied to retake the exam (attempt ${n + 1} of ${maxExam()})`))
    });
    held = false;
    aud({ action: "exam_app.retake", targetType: "application", targetId: S.u.uid, summary: `Applied to retake the exam (attempt ${n + 1} of ${maxExam()})`, before: { attempt: n }, after: { attempt: n + 1 } });
    await notify(`Your retake application (attempt ${n + 1} of ${maxExam()}) was sent and is pending review.`);
    await reload(); toast("Retake application sent.");
  } catch (err) { console.error(err); if (held) await releaseSeat(sure); toast("Failed: " + (err.code || err.message)); }
});


/* ---------- Rejected exam application: fix and resubmit (limit: MAX_APP) ---------- */
document.addEventListener("click", async e => {
  if (!e.target.closest("[data-reapply]")) return;
  const A = a(), n = appTry(), P = S.prof;
  if (!A || A.exam?.status !== "rejected" || n >= MAX_APP) return;
  if (!P.gwaVerified) { toast("Your GWA has not been verified yet."); return; }
  const open = S.schos.filter(isOpen);
  const r = await ask("Are you sure you want to resubmit your exam application?", [], "Yes, resubmit",
    `<p class="note">This is attempt ${n + 1} of ${MAX_APP}. The admin will review it again using your current profile details.</p>`
    + (open.length ? `<label>Scholarship you are applying for<select name="schoId" required><option value="">Choose a scholarship</option>${open.map(s => `<option value="${esc(s.id)}" ${s.id === A.exam.form?.schoId ? "selected" : ""}>${esc(s.name)} · you would get ${esc(coverFull(s, coverage(s, P.gwa)))}</option>`).join("")}</select></label>` : "")
    + schedFields(A.exam.form || {}) + `<label class="chk"><input type="checkbox" required> I am a Filipino citizen and the information in my profile is true.</label>`);
  if (!r) return;
  const sch = S.schos.find(x => x.id === r.schoId);
  if (open.length && !sch) { toast("Choose a scholarship."); return; }
  const badR = schedBad(r); if (badR) { toast(badR); return; }
  let held = false;
  try {
    await claimSeat(r); held = true;
    await updateDoc(doc(db, "applications", S.u.uid), {
      seat: true, appTry: n + 1, name: P.name,
      exam: { status: "pending", reason: "", form: { school: P.school, strand: P.strand, gwa: +P.gwa, income: +P.income, course: P.course, level: P.level || "", courseYears: P.courseYears || "", levelSY: P.levelSY || null, examDate: r.examDate, examTime: r.examTime, examLocation: r.examLocation.trim(), schoId: sch?.id || "", schoName: sch?.name || "" } },
      history: arrayUnion(entry("student", `Resubmitted exam application (attempt ${n + 1} of ${MAX_APP})`))
    });
    held = false;
    aud({ action: "exam_app.resubmitted", targetType: "application", targetId: S.u.uid, summary: `Resubmitted exam application (attempt ${n + 1} of ${MAX_APP})`, before: { attempt: n }, after: { attempt: n + 1, scholarship: sch?.name || "" } });
    await notify(`Your exam application was sent again (attempt ${n + 1} of ${MAX_APP}) and is pending review.`);
    await reload(); toast("Application resubmitted.");
  } catch (err) { console.error(err); if (held) await releaseSeat(r); toast("Failed: " + (err.code || err.message)); }
});


/* ---------- Payouts: the student confirms the money arrived ---------- */
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-got]"); if (!b) return;
  const p = (S.pay || []).find(x => x.id === b.dataset.got);
  if (!p || p.status !== "sent") return;
  if (!await ask("Are you sure you received this payout?", [], "Yes, I received it", `<dl class="sum"><dt>Amount</dt><dd>${esc(peso(p.amount))}</dd><dt>Method</dt><dd>${esc(p.method)}</dd><dt>Reference</dt><dd>${esc(p.ref)}</dd></dl><p class="note warn">Only confirm after the money is in your account or in your hands.</p>`)) return;
  try {
    await updateDoc(doc(db, "payouts", p.id), { status: "received", receivedAt: serverTimestamp() });
    aud({ action: "payout.received", targetType: "payout", targetId: p.id, summary: `Confirmed payout of ${peso(p.amount)} received`, before: { status: "sent" }, after: { status: "received" } });
    await reload(); toast("Thank you. Payout marked as received.");
  } catch (err) { console.error(err); toast("Failed: " + (err.code || err.message)); }
});

/* ---------- Profile: bank account for payouts ---------- */
document.addEventListener("submit", async e => {
  if (e.target.id !== "bf") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector("button");
  const data = { bankName: f.bankName.trim(), accountName: f.accountName.trim(), accountNumber: f.accountNumber.replace(/\s|-/g, "") };
  if (!/^\d{8,20}$/.test(data.accountNumber)) { toast("Enter a valid account number (8 to 20 digits)."); return; }
  if (data.accountNumber !== String(f.accountNumber2 || "").replace(/\s|-/g, "")) { toast("The two account numbers do not match."); return; }
  if (["bankName", "accountName", "accountNumber"].every(k => data[k] === (S.prof[k] || ""))) { toast("No changes to save."); return; }
  if (!await ask("Confirm your bank details", [], "Yes, they are correct", `<dl class="sum"><dt>Bank</dt><dd>${esc(data.bankName)}</dd><dt>Account name</dt><dd>${esc(data.accountName)}</dd><dt>Account number</dt><dd>${esc(data.accountNumber)}</dd></dl><p class="note warn">Your payouts are sent to this account. Check every detail. Wrong details can delay or lose your payout.</p>`)) return;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "users", S.u.uid), data);
    S.prof = { ...S.prof, ...data }; S.bankEdit = false;
    aud({ action: "profile.bank_saved", targetType: "user", targetId: S.u.uid, summary: "Saved bank details for payouts" });
    toast("Bank details saved."); render();
  } catch (er) { console.error(er); toast("Could not save: " + (er.code || er.message)); }
  btn.disabled = false;
});


/* ---------- Reschedule request (the admin approves or declines) ---------- */
document.addEventListener("click", async e => {
  if (!e.target.closest("[data-resched]")) return;
  const A = a();
  if (!A?.schedule?.published || A.reschedule?.status === "pending" || (A.reschedCount || 0) >= 2) return;
  const cur = mySlot(A);
  const r = await ask("Request a new exam schedule", [{ k: "reason", label: "Reason (required)", area: 1, req: 1 }], "Send request",
    `<p class="note">Current: <b>${esc(cur.examDate)} · ${esc(timeLabel(cur.examTime))}</b>, ${esc(cur.examLocation)}. Choose the new date, time and SM branch. The admin has to approve it.</p>${schedFields(cur)}`);
  if (!r) return;
  const bad = schedBad(r); if (bad) { toast(bad); return; }
  if (slotId(r.examDate, r.examTime, r.examLocation) === slotId(cur.examDate, cur.examTime, cur.examLocation)) { toast("That is your current schedule."); return; }
  const left = 2 - (A.reschedCount || 0);
  if (!await ask("Are you sure you want to reschedule?", [], "Yes, send request", `<dl class="sum"><dt>Current schedule</dt><dd>${esc(cur.examDate)} · ${esc(timeLabel(cur.examTime))}, ${esc(cur.examLocation)}</dd><dt>New schedule</dt><dd>${esc(r.examDate)} · ${esc(timeLabel(r.examTime))}, ${esc(r.examLocation.trim())}</dd><dt>Reason</dt><dd>${esc(r.reason.trim())}</dd></dl><p class="note warn">Your current schedule stays until the admin approves the new one. You can send ${left} reschedule request${left === 1 ? "" : "s"} in total, including this one.</p>`)) return;
  try {
    await updateDoc(doc(db, "applications", S.u.uid), {
      reschedule: { examDate: r.examDate, examTime: r.examTime, examLocation: r.examLocation.trim(), reason: r.reason.trim(), status: "pending", at: Date.now() },
      history: arrayUnion(entry("student", `Requested reschedule to ${r.examDate} ${r.examTime}`))
    });
    aud({ action: "exam_app.reschedule_requested", targetType: "application", targetId: S.u.uid, summary: `Requested reschedule to ${r.examDate} ${r.examTime}`, before: cur, after: { examDate: r.examDate, examTime: r.examTime, examLocation: r.examLocation.trim() } });
    await notify("Your reschedule request was sent. The admin will review it.");
    await reload(); toast("Reschedule request sent.");
  } catch (err) { console.error(err); toast("Failed: " + (err.code || err.message)); }
});


/* ---------- Semester renewal form ---------- */
document.addEventListener("submit", async e => {
  if (e.target.id !== "rf") return;
  e.preventDefault();
  const sa = Object.values(S.sapps).find(m => m.status === "approved"); if (!sa) return;
  const gwa = +new FormData(e.target).get("gwa"), failed = +new FormData(e.target).get("failed"), file = e.target.elements.file.files[0], btn = e.target.querySelector("button"), t = curTerm(), id = S.u.uid + "_" + t.id;
  if (!(gwa >= 60 && gwa <= 100)) { toast("Enter a GWA between 60 and 100."); return; }
  if (!(Number.isInteger(failed) && failed >= 0 && failed <= 30)) { toast("Enter how many subjects you failed (0 if none)."); return; }
  const bad = file ? await checkFile(file) : "Choose your grade report."; if (bad) { toast(bad); return; }
  btn.disabled = true;
  try {
    const path = `${S.u.uid}/renewal/${t.id}-${Date.now()}.${extOf(file)}`;
    await uploadPrivate(path, file);
    await setDoc(doc(db, "renewals", id), { uid: S.u.uid, schoId: sa.schoId, schoName: sa.schoName, name: sa.name, email: sa.email, term: t.id, termLabel: t.label, gwa, failed, file: { path, name: file.name }, status: "submitted", submittedAt: serverTimestamp() });
    aud({ action: "renewal.submitted", targetType: "renewal", targetId: id, summary: `Submitted renewal for ${t.label}` });
    await reload(); toast("Renewal sent. The admin will review it.");
  } catch (er) { console.error(er); toast("Failed: " + (er.code || er.message)); }
  btn.disabled = false;
});

/* ---------- Bank details: locked until the student presses Edit ---------- */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-bank-edit],[data-bank-cancel]"); if (!b) return;
  S.bankEdit = b.hasAttribute("data-bank-edit"); render();
});

/* ---------- Profile details: locked until the student presses Edit ---------- */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-prof-edit],[data-prof-cancel]"); if (!b) return;
  S.profEdit = b.hasAttribute("data-prof-edit"); render();
});