/* AVENZA – student enrollment: details + ID documents, reviewed by an admin. */
import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, multiFactor, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, getDoc, setDoc, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { esc, ask, LEVELS, BACKGROUNDS, yearNo, syStart } from "./core.js";
import { checkFile, uploadPrivate, extOf } from "./files.js";
import { stageAudit } from "./audit.js";

/* Maximum enrollment submissions per student (an admin can grant extra attempts). Keep in sync with firestore.rules. */
const MAX_ENROLL = 3;

const $ = id => document.getElementById(id);
const stage = $("stage");

/* ---------- Form definition ---------- */
const age = d => { const t = new Date(d), n = new Date(); let a = n.getFullYear() - t.getFullYear(); if (n < new Date(n.getFullYear(), t.getMonth(), t.getDate())) a--; return a; };
const num = (v, lo, hi) => v !== "" && Number.isFinite(+v) && +v >= lo && +v <= hi;
const PHONE = /^(09|\+639)\d{9}$/;

const STEPS = [
  { title: "Personal", hint: "Enter these exactly as they appear on your ID.", fields: [
    { k: "name", label: "Full name", ac: "name", check: v => v.trim().split(/\s+/).length >= 2 || "Enter your first and last name." },
    { k: "birthdate", label: "Birthdate", type: "date", check: v => !v ? "Select your birthdate." : (age(v) < 14 || age(v) > 45) ? "Check your birthdate." : "" },
    { k: "phone", label: "Mobile number", type: "tel", ac: "tel", ph: "09123456789", check: v => PHONE.test(v.replace(/\s|-/g, "")) || "Use a Philippine mobile number, like 09123456789." },
    { k: "address", label: "Home address", wide: 1, ac: "street-address", check: v => v.trim().length >= 10 || "Enter your complete address (street, barangay, city)." }
  ] },
  { title: "Academic", hint: "Use the details of your last school. ALS graduates can use the rating on their certificate.", fields: [
    { k: "background", label: "Where did you finish high school?", select: Object.entries(BACKGROUNDS), check: v => v ? true : "Choose where you finished high school." },
    { k: "school", label: "School you graduated from", check: v => v.trim().length >= 3 || "Enter your school name." },
    { k: "strand", label: "Strand / track", strand: 1, when: d => (d.background || "shs") === "shs", check: v => v.trim().length >= 2 || "Enter your strand or track." },
    { k: "lrn", label: "LRN (optional)", ph: "12 digits", check: v => !v || /^\d{12}$/.test(v) || "An LRN has exactly 12 digits." },
    { k: "course", label: "Course (first choice, or your current course)", check: v => v.trim().length >= 3 || "Enter the course you plan to take." },
    { k: "level", label: "Current level", select: Object.entries(LEVELS), check: v => !v ? "Choose your current level." : v === "shs" && (S.data.background || "shs") !== "shs" ? "You did not take Senior High School, so choose incoming college or your college year." : true },
    { k: "courseYears", label: "How many years is your course?", select: [[2, "2 years"], [3, "3 years"], [4, "4 years (most courses)"], [5, "5 years"], [6, "6 years"]], when: d => yearNo(d.level) > 0,
      check: v => !v ? "Choose how many years your course is." : +v < yearNo(S.data.level) ? "Your course cannot be shorter than your current year." : true },
    { k: "gwa", label: "Latest GWA or general average (%)", type: "number", step: "0.01", check: v => num(v, 60, 100) || "Enter a GWA between 60 and 100." }
  ] },
  { title: "Household", hint: "Used only to check scholarship eligibility.", fields: [
    { k: "income", label: "Annual household income (₱)", type: "number", check: v => num(v, 0, 100000000) || "Enter a number, or 0 if none." },
    { k: "guardian", label: "Parent or guardian name", check: v => v.trim().split(/\s+/).length >= 2 || "Enter your guardian's full name." },
    { k: "guardianPhone", label: "Guardian mobile number", type: "tel", ph: "09123456789", check: v => PHONE.test(v.replace(/\s|-/g, "")) || "Use a Philippine mobile number, like 09123456789." }
  ] },
  { title: "Documents", hint: "PDF, JPG or PNG, up to 5 MB each. Make sure every detail is readable." },
  { title: "Review" }
];
const DOCS = [
  { key: "idFront", label: "Valid ID (front)" },
  { key: "idBack", label: "Valid ID (back)" },
  { key: "proof", label: "Grade report, Form 138, or ALS certificate (showing your GWA or rating)" },
  { key: "incomeProof", label: "Proof of annual household income (ITR, BIR or barangay certificate)" }
];

/* ---------- State ---------- */
const S = { user: null, step: 0, data: {}, files: {}, prev: {}, attempt: 1, busy: false };

onAuthStateChanged(auth, async user => {
  if (!user) { location.href = "login.html"; return; }
  if (multiFactor(user).enrolledFactors.length === 0) { location.href = "setup2fa.html"; return; }
  S.user = user;
  try {
    let prof = await getDoc(doc(db, "users", user.uid));
    if (!prof.exists()) {
      await setDoc(doc(db, "users", user.uid), { role: "student", name: user.displayName || "", email: user.email, createdAt: serverTimestamp() });
      prof = await getDoc(doc(db, "users", user.uid));
    }
    if (prof.data().role === "admin") { location.href = "admin.html"; return; }
    const snap = await getDoc(doc(db, "enrollments", user.uid));
    const e = snap.exists() ? snap.data() : null;
    if (e?.status === "approved") { location.href = "dashboard.html"; return; }
    S.enr = e;
    if (e) { S.attempt = (e.attempt || 1) + 1; S.data = { ...e.form }; S.prev = Object.fromEntries((e.files || []).map(f => [f.key, f])); }
    else S.data = { name: user.displayName || "" };
    document.body.style.visibility = "visible";
    if (e?.status === "pending") status("pending"); else if (e?.status === "declined") status("declined"); else form();
  } catch (err) {
    console.error(err);
    document.body.style.visibility = "visible";
    stage.innerHTML = `<div class="en-card"><h1>We could not load your enrollment</h1><p class="lead">${esc(err.code || err.message)}. Check your connection and refresh the page.</p></div>`;
  }
});

/* ---------- Views ---------- */
function status(kind) {
  const e = S.enr, used = e.attempt || 1, limit = MAX_ENROLL + (e.bonus || 0), left = limit - used;
  stage.innerHTML = kind === "pending"
    ? `<div class="en-card state"><span class="state-badge wait">Under review</span><h1>Your enrollment is being reviewed</h1>
       <p class="lead">An admin is checking your details and ID. You will get a notification and an email once there is a decision. You can close this page.</p>
       <dl class="sum"><dt>Submitted by</dt><dd>${esc(e.form?.name)}</dd><dt>School</dt><dd>${esc(e.form?.school)}</dd><dt>Attempt</dt><dd>${used} of ${limit}</dd></dl></div>`
    : `<div class="en-card state"><span class="state-badge bad">${left > 0 ? "Needs changes" : "No attempts left"}</span><h1>Your enrollment was declined</h1>
       <p class="lead">The admin left this reason:</p><blockquote>${esc(e.reason || "No reason was given.")}</blockquote>
       <p class="lead">Attempt ${used} of ${limit}. ${left > 0 ? `You have ${left} attempt${left === 1 ? "" : "s"} left. Fix the problem and send it again. Your previous answers and files are kept.` : "You have used all your attempts. Please contact the scholarship office to ask for another chance."}</p>
       ${left > 0 ? `<div class="en-acts"><button class="btn" id="redo">Edit and resubmit</button></div>` : ""}</div>`;
  $("redo")?.addEventListener("click", () => { S.step = 0; form(); });
}

function form() {
  const st = STEPS[S.step], last = S.step === STEPS.length - 1;
  const head = `<ol class="en-steps">${STEPS.map((x, i) => `<li class="${i < S.step ? "done" : i === S.step ? "now" : ""}"><i>${i < S.step ? "✓" : i + 1}</i><span>${x.title}</span></li>`).join("")}</ol>`;
  let body = "";
  if (st.fields) body = `<div class="fgrid">${st.fields.map(f => field(f)).join("")}</div>`;
  else if (st.title === "Documents") body = DOCS.map(d => docRow(d)).join("");
  else body = review();
  stage.innerHTML = `${head}<form class="en-card" id="enf" novalidate>
    <h1>${st.title === "Review" ? "Review and submit" : "Step " + (S.step + 1) + ": " + st.title}</h1>
    ${st.hint ? `<p class="lead">${st.hint}</p>` : ""}${body}
    <p class="fe form-err" id="formErr" role="alert"></p>
    <div class="en-acts">${S.step ? `<button type="button" class="btn alt" id="back">Back</button>` : "<span></span>"}
      <button class="btn" type="submit" id="next" ${last ? "disabled" : ""}>${last ? "Submit for review" : "Continue"}</button></div></form>`;
  $("enf").addEventListener("submit", onSubmit);
  $("back")?.addEventListener("click", () => { S.step--; form(); scrollTo(0, 0); });
  if (st.fields) $("enf").addEventListener("input", e => {
    const n = e.target.name; if (!n) return;
    if (n === "strandPick") { S.data.strandPick = e.target.value; S.data.strand = e.target.value === "Other" ? "" : e.target.value; clearErr("strand"); form(); $("f-strand")?.focus(); return; }
    if (n === "background") { S.data.background = e.target.value; clearErr(n); form(); return; }
    if (n === "level") { S.data.level = e.target.value; if (!yearNo(S.data.level)) S.data.courseYears = ""; clearErr(n); form(); return; }
    S.data[n] = e.target.value; clearErr(n);
  });
  if (st.title === "Documents") $("enf").addEventListener("change", onFile);
  if (last) $("ack").addEventListener("change", e => { $("next").disabled = !e.target.checked; });
  $("enf").querySelector("input")?.focus({ preventScroll: true });
}

const STRANDS = ["STEM", "ABM", "HUMSS", "GAS", "TVL - ICT", "TVL - Home Economics", "TVL - Industrial Arts", "TVL - Agri-Fishery", "Arts and Design", "Sports"];
const strandPick = () => { const v = S.data.strand || ""; return S.data.strandPick || (STRANDS.includes(v) ? v : v ? "Other" : ""); };
const strandField = () => { const pick = strandPick(), other = pick === "Other";
  return `<div class="fld wide"><label for="f-strandPick">Strand / track</label>
  <select id="f-strandPick" name="strandPick" aria-describedby="e-strand"><option value="">Choose your strand</option>${STRANDS.map(s => `<option ${pick === s ? "selected" : ""}>${esc(s)}</option>`).join("")}<option ${other ? "selected" : ""}>Other</option></select>
  ${other ? `<input id="f-strand" name="strand" type="text" placeholder="Type your strand or track" value="${esc(STRANDS.includes(S.data.strand) ? "" : S.data.strand)}" style="margin-top:8px">` : ""}
  <small class="fe" id="e-strand"></small></div>`; };
const selectField = f => `<div class="fld"><label for="f-${f.k}">${f.label}</label><select id="f-${f.k}" name="${f.k}" aria-describedby="e-${f.k}"><option value="">Choose…</option>${f.select.map(([v, l]) => `<option value="${v}" ${String(S.data[f.k] ?? "") === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select><small class="fe" id="e-${f.k}"></small></div>`;
const field = f => f.when && !f.when(S.data) ? "" : f.strand ? strandField() : f.select ? selectField(f) : `<div class="fld ${f.wide ? "wide" : ""}"><label for="f-${f.k}">${f.label}</label>
  <input id="f-${f.k}" name="${f.k}" type="${f.type || "text"}" ${f.step ? `step="${f.step}"` : ""} ${f.ph ? `placeholder="${f.ph}"` : ""} ${f.ac ? `autocomplete="${f.ac}"` : ""} value="${esc(S.data[f.k])}" aria-describedby="e-${f.k}">
  <small class="fe" id="e-${f.k}"></small></div>`;

const docRow = d => {
  const f = S.files[d.key], p = S.prev[d.key];
  return `<div class="fld"><label>${d.label}</label><div class="drop ${f || p ? "has" : ""}">
    <div><b>${f ? esc(f.name) : p ? esc(p.name) : "No file chosen"}</b><small>${f ? (f.size / 1048576).toFixed(2) + " MB, ready to upload" : p ? "Already uploaded. Choose a file only to replace it." : "PDF, JPG or PNG, max 5 MB"}</small></div>
    <label class="btn alt pick">${f || p ? "Replace" : "Choose file"}<input type="file" data-d="${d.key}" accept=".pdf,.jpg,.jpeg,.png" hidden></label></div>
    <small class="fe" id="e-${d.key}"></small></div>`;
};

function review() {
  const d = S.data, row = (l, v) => `<dt>${l}</dt><dd>${esc(v || "-")}</dd>`;
  return `<dl class="sum">${row("Name", d.name)}${row("Birthdate", d.birthdate)}${row("Mobile", d.phone)}${row("Address", d.address)}
    ${row("High school", BACKGROUNDS[d.background])}${row("School", d.school)}${row("Strand", d.strand)}${row("LRN", d.lrn)}${row("Course", d.course)}${row("Level", LEVELS[d.level])}${yearNo(d.level) ? row("Course length", d.courseYears ? d.courseYears + " years" : "") : ""}${row("GWA", d.gwa ? d.gwa + "%" : "")}
    ${row("Annual income", d.income !== "" ? "₱" + (+d.income).toLocaleString() : "")}${row("Guardian", d.guardian)}${row("Guardian mobile", d.guardianPhone)}
    ${DOCS.map(x => row(x.label, S.files[x.key]?.name || S.prev[x.key]?.name)).join("")}</dl>
    <label class="chk"><input type="checkbox" id="ack"> I confirm that everything above is true and the documents are mine. I understand that false information can disqualify me. I also agree that Avenza and the scholarship office may collect and process my personal data, IDs, income proof and bank details for this scholarship, as stated in the Data Privacy Act of 2012.</label>`;
}

/* ---------- Behaviour ---------- */
const clearErr = k => { const e = $("e-" + k), i = $("f-" + k); if (e) e.textContent = ""; if (i) i.removeAttribute("aria-invalid"); };
const setErr = (k, m) => { const e = $("e-" + k), i = $("f-" + k); if (e) e.textContent = m; if (i) i.setAttribute("aria-invalid", "true"); };

async function onFile(e) {
  const inp = e.target.closest("input[type=file]"); if (!inp?.files[0]) return;
  const k = inp.dataset.d, file = inp.files[0], bad = await checkFile(file);
  if (bad) { inp.value = ""; $("e-" + k).textContent = bad; return; }
  S.files[k] = file; form();
}

function validateStep() {
  const st = STEPS[S.step]; let first = null;
  if (st.fields) for (const f of st.fields) {
    if (f.when && !f.when(S.data)) continue;
    const r = f.check(String(S.data[f.k] ?? ""));
    if (r !== true && r) { setErr(f.k, r); first = first || f.k; }
  }
  if (st.title === "Documents") for (const d of DOCS) if (!S.files[d.key] && !S.prev[d.key]) { $("e-" + d.key).textContent = "This document is required."; first = first || d.key; }
  if (first) { ($("f-" + first) || $("e-" + first)).scrollIntoView({ block: "center" }); $("f-" + first)?.focus(); }
  return !first;
}

async function onSubmit(e) {
  e.preventDefault();
  if (S.busy) return;
  if (S.step < STEPS.length - 1) { if (validateStep()) { S.step++; form(); scrollTo(0, 0); } return; }
  if (!await ask("Are you sure you want to submit your enrollment?", [], "Yes, submit", `<p class="note">An admin will review your details and documents. You cannot edit them while they are being reviewed.</p>`)) return;
  S.busy = true; const btn = $("next"); btn.disabled = true; btn.textContent = "Uploading…"; $("formErr").textContent = "";
  try {
    const uid = S.user.uid, files = [];
    for (const d of DOCS) {
      const f = S.files[d.key];
      if (f) { const path = `${uid}/enroll/${d.key}-${Date.now()}.${extOf(f)}`; await uploadPrivate(path, f); files.push({ key: d.key, label: d.label, path, name: f.name }); }
      else files.push({ ...S.prev[d.key], key: d.key, label: d.label });
    }
    const payload = Object.fromEntries(Object.entries(S.data).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
    delete payload.strandPick;
    if (payload.background && payload.background !== "shs") payload.strand = payload.background === "oldhs" ? "Not applicable (old curriculum)" : "Not applicable (ALS)";
    if (yearNo(payload.level)) payload.courseYears = +payload.courseYears; else delete payload.courseYears;
    payload.levelSY = syStart(); payload.consent = true;
    payload.phone = payload.phone.replace(/\s|-/g, ""); payload.guardianPhone = payload.guardianPhone.replace(/\s|-/g, "");
    payload.gwa = +payload.gwa; payload.income = +payload.income;
    const batch = writeBatch(db);
    batch.set(doc(db, "enrollments", uid), { uid, email: S.user.email, form: payload, files, status: "pending", reason: "", attempt: S.attempt, bonus: S.enr?.bonus || 0, submittedAt: serverTimestamp() });
    stageAudit(batch, { action: "enrollment.submitted", targetType: "enrollment", targetId: uid, summary: `Submitted enrollment (attempt ${S.attempt})`, role: "student" });
    await batch.commit();
    S.enr = { form: payload, files, status: "pending", attempt: S.attempt, bonus: S.enr?.bonus || 0 };
    status("pending"); scrollTo(0, 0);
  } catch (err) {
    console.error(err);
    S.busy = false; btn.disabled = false; btn.textContent = "Submit for review";
    $("formErr").textContent = "Could not submit: " + (err.code || err.message) + ". Nothing was sent, you can try again.";
    return;
  }
  S.busy = false;
}

$("logout").addEventListener("click", async e => { e.preventDefault(); await signOut(auth); location.href = "index.html"; });