import { auth, db } from "./firebase-config.js";
import { esc, tag, when, toast, ask, entry, cap, peso, meets, reqText, tiersOf, coverage, coverText, levelText, durText, lastBase, syStart, curTerm, renewalOpen, amountText, coverFull, BACKGROUNDS, MAX_FAILED_SUBJECTS } from "./core.js";
import { stageAudit, logAudit } from "./audit.js";
import { signedUrl } from "./files.js";
import { icon } from "./icons.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, getDoc, setDoc, updateDoc, addDoc, getDocs, collection, arrayUnion, serverTimestamp, query, orderBy, limit, writeBatch, Timestamp, increment }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const MAIL_FN = "https://oqpgvxaswfpcjonglrdy.supabase.co/functions/v1/notify-email";
async function mailIt(to, text) {
  if (!to || !text) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(MAIL_FN, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ to, text })
    });
  } catch (e) { console.warn("Email not sent:", e); }
}

const $ = id => document.getElementById(id);
const S = {};
const TITLES = { enroll: "Enrollment Review", changes: "Profile Changes", apps: "Examination Applications", sched: "Exam Schedules", res: "Exam Results", docs: "Document Verification", schos: "Scholarships", sapps: "Scholarship Applications", payouts: "Payouts", renew: "Renewals", sch: "Program Information", ann: "Announcements", people: "Applicant Management", audit: "Audit Log" };
let page = "enroll";
const ICON = Object.fromEntries(Object.keys(TITLES).map(k => [k, icon(k === "renew" ? "docs" : k)]));
const pend = k => k === "changes" && S.chg ? S.chg.filter(c => c.status === "pending").length : k === "enroll" && S.enr ? S.enr.filter(e => e.status === "pending").length : k === "apps" && S.apps ? S.apps.filter(a => a.exam.status === "pending").length : k === "sapps" && S.sapps ? S.sapps.filter(a => a.status === "pending").length : k === "renew" && S.ren ? S.ren.filter(r => r.status === "submitted").length : 0;
const navHtml = () => Object.entries(TITLES).map(([k, v]) => `<button data-p="${k}"><span class="ic">${ICON[k]}</span>${v}${pend(k) ? `<em class="pill">${pend(k)}</em>` : ""}</button>`).join("");
$("nav").innerHTML = navHtml();

onAuthStateChanged(auth, async u => { if (u) { S.u = u; await load(); } });

async function load() {
  try {
    const rows = async c => (await getDocs(collection(db, c))).docs.map(d => ({ id: d.id, ...d.data() }));
    S.apps = await rows("applications"); S.docs = await rows("documents"); S.ann = await rows("announcements");
    S.schos = await rows("scholarships"); S.sapps = await rows("scholarshipApps");
    try { S.pay = await rows("payouts"); S.pay.sort((x, y) => (y.sentAt?.seconds || 0) - (x.sentAt?.seconds || 0)); }
    catch (e) { console.warn("Payouts not loaded:", e.code || e.message); S.pay = []; }
    S.chg = await rows("changeRequests"); S.chg.sort((x, y) => (y.createdAt?.seconds || 0) - (x.createdAt?.seconds || 0));
    S.enr = await rows("enrollments"); S.enr.sort((x, y) => (y.submittedAt?.seconds || 0) - (x.submittedAt?.seconds || 0));
    S.sapps.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    S.ann.sort((a, b) => (b.ts?.seconds || 0) - (a.ts?.seconds || 0));
    try { S.ren = await rows("renewals"); S.ren.sort((x, y) => (y.submittedAt?.seconds || 0) - (x.submittedAt?.seconds || 0)); } catch (e) { console.warn("Renewals not loaded:", e.code || e.message); S.ren = []; }
    try { S.slots = Object.fromEntries((await rows("examSlots")).map(x => [x.id, x])); } catch (e) { S.slots = {}; }
    const st = await getDoc(doc(db, "settings", "scholarship")); S.set = st.exists() ? st.data() : {};
    render();
    sweepOverdue().catch(console.warn);
    sweepCompleted().catch(console.warn);
  } catch (e) { console.error(e); $("view").innerHTML = `<div class="card"><p class="note">Could not load data (${esc(e.code || e.message)}). Make sure the rules are published and your user has role "admin".</p></div>`; }
}

const dstat = id => S.docs.filter(d => d.uid === id);
const need = () => (S.set.docs || ["Report card", "Proof of household income", "Birth certificate"]).length;
const docsOk = id => dstat(id).filter(d => d.status === "approved").length >= need();
const exStat = a => ({ pending: "Pending", approved: "Approved", rejected: "Rejected" }[a.exam.status]);
const resStat = a => a.result.status === "awaiting" ? "Awaiting" : a.result.status === "passed" ? "Passed" : "Failed";

function table(cols, rows, statuses) {
  return `<div class="tools"><input class="ts" type="search" placeholder="Search…">${statuses ? `<select class="tf"><option value="">All statuses</option>${statuses.map(s => `<option>${s}</option>`).join("")}</select>` : ""}</div>
  <div class="tw"><table><thead><tr>${cols.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}" class="empty">Nothing to show.</td></tr>`}</tbody></table></div>`;
}
const btn = (act, id, label, cls = "") => `<button class="sm ${cls}" data-a="${act}" data-id="${id}">${label}</button>`;
const card = (h, body) => `<section class="card"><div class="head"><h2>${h}</h2></div>${body}</section>`;
const nm = a => `<b>${esc(a.name)}</b><br><small>${esc(a.appId)}${(a.examAttempt || 1) > 1 ? " · exam attempt " + a.examAttempt : ""}</small>`;

let docUser = null; /* applicant whose documents are open in Document Verification */

const enrOf = id => (S.enr || []).find(x => x.id === id);

function docDetail(id) {
  const e = enrOf(id), a = S.apps.find(x => x.id === id) || { name: e?.form?.name || id, appId: "" }, ds = dstat(id);
  const ok = ds.filter(d => d.status === "approved").length;
  const enrollment = e ? card("Enrollment documents", `<p class="note">Uploaded with the enrollment form. They are approved or declined together with the student's details.</p>`
    + table(["Document", "Status"], (e.files || []).map(x => [
        `<a href="#" data-file="${esc(x.path || "")}" data-doc="${esc(e.id)}">${esc(x.label)}</a><br><small>${esc(x.name)}</small>`,
        tag(cap(e.status)) + (e.reason ? `<br><small>${esc(e.reason)}</small>` : "")]))
    + `<p>${btn("enrview", e.id, e.status === "pending" ? "Review enrollment" : "View enrollment", e.status === "pending" ? "" : "alt")}</p>`) : "";
  return `<p>${btn("dback", "", "← Back to applicants", "alt")}</p>` +
    `<h2 class="who">${esc(a.name)} <small>${esc(a.appId)}</small></h2>` + enrollment +
    card("Exam documents", ds.length ? `<p class="note">${ok} of ${ds.length} documents approved.</p>` +
      table(["Document", "Status", "Actions"], ds.map(d => [
        `<a href="#" data-file="${esc(d.path || "")}" data-url="${esc(d.url || "")}" data-doc="${esc(d.id)}">${esc(d.name)}</a><br><small>${esc(d.fileName)}</small>`,
        tag(d.status === "correction" ? "Correction" : d.status[0].toUpperCase() + d.status.slice(1)) + (d.reason ? `<br><small>${esc(d.reason)}</small>` : ""),
        d.status === "submitted" ? btn("dok", d.id, "Approve") + btn("dfix", d.id, "Request correction", "bad") : ""
      ])) : `<p class="note">No exam documents yet. Students upload them after they pass the exam.</p>`);
}

/* Exam schedule of an application: the confirmed one, or the date the student asked for while still pending. */
const schedOf = a => { const s = a.schedule, f = a.exam.form || {}; return { date: s?.date || f.examDate || "", time: s?.time || f.examTime || "", loc: s?.location || f.examLocation || "", confirmed: !!s?.published }; };
const schedCell = a => { const s = schedOf(a); return s.date ? `${esc(s.date)} · ${esc(s.time)}<br><small>${esc(s.loc || "No location")}</small>` : "-"; };

const seatsOf = s => { const c = (S.slots || {})[slotKey(s.date, s.time, s.loc)]?.count; return c == null ? "-" : `${c} / ${SLOT_CAP}`; };
const reschedCard = () => {
  const q = S.apps.filter(a => a.reschedule?.status === "pending");
  return q.length ? card("Reschedule requests", table(["Applicant", "Current", "Requested", "Reason", "Actions"], q.map(a => { const c = schedOf(a), r = a.reschedule;
    return [nm(a), `${esc(c.date)} · ${esc(c.time)}<br><small>${esc(c.loc)}</small>`, `<b>${esc(r.examDate)} · ${esc(r.examTime)}</b><br><small>${esc(r.examLocation)} · ${esc(seatsOf({ date: r.examDate, time: r.examTime, loc: r.examLocation }))} seats used</small>`, esc(r.reason), btn("rsok", a.id, "Approve") + btn("rsno", a.id, "Decline", "bad")]; }))) : "";
};
const pages = {
  enroll() {
    const c = t => S.enr.filter(e => e.status === t).length, n = (l, v, col) => `<div class="stat" style="--c:${col}"><small>${l}</small><b>${v}</b></div>`;
    return `<section class="stats">${n("Submissions", S.enr.length, "var(--brand2)")}${n("Pending", c("pending"), "var(--wait)")}${n("Approved", c("approved"), "var(--ok)")}${n("Declined", c("declined"), "var(--bad)")}</section>`
      + card("Student enrollment", table(["Student", "School · Course", "Submitted", "Status", "Action"],
        S.enr.map(e => { const f = e.form || {};
          return [`<b>${esc(f.name)}</b><br><small>${esc(e.email)}</small>`, `${esc(f.school)}<br><small>${esc(f.course)}</small>`, when(e.submittedAt) + `<br><small>Attempt ${e.attempt || 1}</small>`,
            tag(cap(e.status)) + (e.reason ? `<br><small>${esc(e.reason)}</small>` : ""),
            btn("enrview", e.id, e.status === "pending" ? "Review" : "View", e.status === "pending" ? "" : "alt")]; }), ["Pending", "Approved", "Declined"]));
  },
  changes() {
    const c = t => S.chg.filter(x => x.status === t).length, n = (l, v, col) => `<div class="stat" style="--c:${col}"><small>${l}</small><b>${v}</b></div>`;
    return `<section class="stats">${n("Requests", S.chg.length, "var(--brand2)")}${n("Pending", c("pending"), "var(--wait)")}${n("Approved", c("approved"), "var(--ok)")}${n("Declined", c("declined"), "var(--bad)")}</section>`
      + card("Profile change requests", table(["Student", "Detail", "Change", "Status", "Action"], S.chg.map(x => [`<b>${esc(x.name)}</b><br><small>${esc(x.email)}</small>`, esc(x.label), `${esc(x.oldValue)} → <b>${esc(x.newValue)}</b>`,
        tag(cap(x.status)) + (x.decision ? `<br><small>${esc(x.decision)}</small>` : ""), btn("chgview", x.id, x.status === "pending" ? "Review" : "View", x.status === "pending" ? "" : "alt")]), ["Pending", "Approved", "Declined"]));
  },
  audit() {
    const L = S.audit || [], acts = [...new Set(L.map(x => x.action))].sort();
    return `<p><button class="btn alt" data-a="auditcsv">Export CSV</button></p>` + card("Audit log", `<p class="note">Entries cannot be edited or deleted, not even by admins. Showing the latest ${L.length}.</p>`
      + table(["Time", "Actor", "Action", "Target", "Details"], L.map(x => [
        `<small>${x.ts?.seconds ? new Date(x.ts.seconds * 1000).toLocaleString() : ""}</small>`,
        `${esc(x.actorEmail)}<br><small>${esc(x.actorRole)}</small>`, `<code>${esc(x.action)}</code>`,
        `${esc(x.targetType)}<br><small>${esc(x.targetId)}</small>`, esc(x.summary) + (x.reason ? `<br><small>Reason: ${esc(x.reason)}</small>` : "")]), acts));
  },
  schos() {
    const used = s => S.sapps.filter(a => a.schoId === s.id && a.status === "approved").length;
    return `<p><button class="btn" data-a="newsch">+ New scholarship</button> <button class="btn alt" data-a="recount">Recount slots</button></p>` + card("Scholarships", table(["Scholarship", "Requirements", "Deadline · Slots", "Status", "Actions"],
      S.schos.map(s => [`<b>${esc(s.name)}</b><br><small>${esc(s.provider)}</small>`, esc(reqText(s)), `${esc(s.deadline || "No deadline")}${s.slots ? ` · ${used(s)} / ${s.slots} filled (${Math.max(0, s.slots - used(s))} left)` : ""}`, tag(s.status === "open" ? "Open" : "Closed"), btn("editsch", s.id, "Edit", "alt") + btn("togsch", s.id, s.status === "open" ? "Close" : "Open")])));
  },
  sapps() {
    return card("Scholarship applications", table(["Applicant", "Scholarship", "GWA · Income · Course", "Auto-check", "Status", "Actions"],
      S.sapps.map(a => {
        const s = S.schos.find(x => x.id === a.schoId), miss = s ? meets(s, a.form) : [];
        return [`<b>${esc(a.name)}</b><br><small>${esc(a.email)}</small>`, esc(a.schoName), `${esc(a.form.gwa)}% · ₱${(+a.form.income).toLocaleString()}<br><small>${esc(a.form.course)} · ${esc(coverText(a.form.coverage ?? (s ? coverage(s, a.form.gwa) : 0)))}</small>`,
          miss.length ? tag("Not qualified") + `<br><small>${esc(miss.join("; "))}</small>` : tag("Qualified"),
          tag(cap(a.status)) + (a.probation ? " " + tag("Probation") : "") + (a.failedTotal ? `<br><small>${a.failedTotal} of ${MAX_FAILED_SUBJECTS} failed subjects</small>` : "") + (a.reason ? `<br><small>${esc(a.reason)}</small>` : ""),
          a.status === "pending" ? btn("sok", a.id, "Approve") + btn("sno", a.id, "Reject", "bad")
            : a.status === "approved" ? btn("payout", a.id, "Send payout") + btn("srevoke", a.id, "Revoke", "bad") + btn("sstop", a.id, "Stopped / End", "alt") + (paidOf(a.id) ? `<br><small>${esc(peso(paidOf(a.id)))} sent</small>` : "") : ""];
      }), ["Pending", "Approved", "Probation", "Ended", "Completed", "Rejected"]));
  },
  payouts() {
    const L = S.pay || [], total = L.reduce((n, p) => n + (+p.amount || 0), 0), c = t => L.filter(p => p.status === t).length;
    const n = (l, v, col) => `<div class="stat" style="--c:${col}"><small>${l}</small><b>${v}</b></div>`;
    return `<section class="stats">${n("Total sent", esc(peso(total)), "var(--brand2)")}${n("Payouts", L.length, "var(--ok)")}${n("Awaiting confirmation", c("sent"), "var(--wait)")}${n("Received", c("received"), "var(--ok)")}</section>`
      + `<p><button class="btn alt" data-a="paycsv">Export CSV</button></p>`
      + card("Payouts", `<p class="note">To send a payout, open Scholarship Applications and press Send payout on an approved application. Avenza records and announces the payout. It does not move money itself.</p>`
        + table(["Student", "Scholarship", "Amount", "Method · Reference", "Sent", "Status"], L.map(p => [`<b>${esc(p.name)}</b><br><small>${esc(p.email)}</small>`, esc(p.schoName), `<b>${esc(peso(p.amount))}</b>`,
          `${esc(p.method)}<br><small>Ref ${esc(p.ref)}${p.note ? " · " + esc(p.note) : ""}</small>`, `${esc(when(p.sentAt))}<br><small>by ${esc(p.sentBy)}</small>`, tag(cap(p.status))]), ["Sent", "Received"]));
  },
  sch() {
    const s = S.set, v = (k, d) => (s[k] || d || []);
    const L = (k, d) => (Array.isArray(v(k, d)) ? v(k, d).join("\n") : v(k, d));
    return card("Scholarship information", `<p class="note">Review each field against the latest official SM Foundation guidelines before publishing. Leave a field empty to use the default text.</p>
    <form class="fm" id="sf" style="margin-top:12px">
    ${[["benefits", "Benefits (one per line)"], ["courses", "Priority courses (one per line)"], ["quals", "Qualifications (one per line)"], ["docs", "Required documents (one per line)"]].map(([k, l]) => `<label>${l}<textarea name="${k}" rows="5" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:12px">${esc(L(k))}</textarea></label>`).join("")}
    <label>Application instructions<input name="instructions" value="${esc(s.instructions)}"></label>
    <label>Application period / deadlines<input name="deadlines" value="${esc(s.deadlines)}"></label>
    <button class="btn" type="submit">Save</button></form>`);
  },
  apps() {
    const c = t => S.apps.filter(a => a.exam.status === t).length, n = (l, v, col) => `<div class="stat" style="--c:${col}"><small>${l}</small><b>${v}</b></div>`;
    return `<section class="stats">${n("Total applicants", S.apps.length, "var(--brand2)")}${n("Pending", c("pending"), "var(--wait)")}${n("Approved", c("approved"), "var(--ok)")}${n("Rejected", c("rejected"), "var(--bad)")}</section>` + card("Examination applications", table(["Applicant", "School · Course", "GWA / Income", "Status", "Actions"],
      S.apps.map(a => { const f = a.exam.form; return [nm(a), `${esc(f.school)}<br><small>${esc(f.course)}${f.schoName ? " · " + esc(f.schoName) : ""}</small>`, `${f.gwa}% · ₱${(+f.income).toLocaleString()}`, tag(exStat(a)) + (a.exam.reason ? `<br><small>${esc(a.exam.reason)}</small>` : ""), a.exam.status === "pending" ? btn("approve", a.id, "Approve") + btn("reject", a.id, "Reject", "bad") : ""]; }), ["Pending", "Approved", "Rejected"]));
  },
  sched() {
    const rows = S.apps.filter(a => a.exam.status !== "rejected" && schedOf(a).date)
      .sort((x, y) => (schedOf(x).date + schedOf(x).time).localeCompare(schedOf(y).date + schedOf(y).time));
    const today = new Date().toISOString().slice(0, 10), n = (l, v, col) => `<div class="stat" style="--c:${col}"><small>${l}</small><b>${v}</b></div>`;
    return `<section class="stats">${n("Scheduled", rows.filter(a => schedOf(a).confirmed).length, "var(--ok)")}${n("Awaiting approval", rows.filter(a => !schedOf(a).confirmed).length, "var(--wait)")}${n("Upcoming", rows.filter(a => schedOf(a).confirmed && schedOf(a).date >= today).length, "var(--brand2)")}</section>`
      + reschedCard() + card("Student exam schedules", `<p>${btn("schedcsv", "", "Export CSV", "alt")}</p><p class="note">Students choose their own date, time and SM branch (no Saturday or Sunday). The schedule is confirmed when you approve the application. Sorted by date.</p>`
        + table(["Date", "Time", "Location", "Seats", "Applicant", "Status", "Action"], rows.map(a => { const s = schedOf(a);
          return [esc(s.date), esc(s.time), esc(s.loc || "-"), seatsOf(s), nm(a), s.confirmed ? tag(s.date < today ? "Done" : "Scheduled") : tag("Pending"), s.confirmed ? btn("sched", a.id, "Change", "alt") : ""]; }), ["Scheduled", "Done", "Pending"]));
  },
  res() {
    const ok = S.apps.filter(a => a.exam.status === "approved" && a.schedule);
    return card("Examination results", `<p>${btn("rescsv", "", "Export CSV", "alt")}</p>` + table(["Applicant", "Exam schedule", "Result", "Published", "Actions"], ok.map(a => [nm(a), schedCell(a), tag(resStat(a)), a.result.published ? tag("Published") : tag("Draft"),
      a.result.published ? (a.result.status === "failed" && (a.examAttempt || 1) >= 2 + (a.examBonus || 0) ? btn("xtra", a.id, "Allow another attempt", "alt") : "") : btn("pass", a.id, "Pass") + btn("fail", a.id, "Fail", "bad") + (a.result.status !== "awaiting" ? btn("pubres", a.id, "Publish") : "")]), ["Awaiting", "Passed", "Failed"]));
  },
  docs() {
    if (docUser) return docDetail(docUser);
    const pending = id => dstat(id).filter(d => d.status === "submitted").length + (enrOf(id)?.status === "pending" ? 1 : 0);
    const ids = [...new Set([...S.docs.map(d => d.uid), ...S.enr.map(e => e.id)])].sort((x, y) => pending(y) - pending(x));
    return card("Applicants with submitted documents", table(["Applicant", "Documents", "Status", "Deadline", "Action"], ids.map(id => {
      const e = enrOf(id), a = S.apps.find(x => x.id === id) || { name: e?.form?.name || id, appId: "" }, ds = dstat(id);
      const n = st => ds.filter(d => d.status === st).length, p = pending(id);
      const tg = p ? tag("Submitted") + `<br><small>${p} to review</small>`
        : n("correction") ? tag("Correction") + `<br><small>Waiting for resubmission</small>`
        : n("rejected") ? tag("Rejected")
        : e?.status === "declined" ? tag("Declined")
        : tag("Approved");
      const cell = (e ? `Enrollment: ${esc(cap(e.status))}<br>` : "") + (ds.length ? `Exam documents: ${n("approved")} / ${ds.length}` : `<small>No exam documents yet</small>`);
      const ap = S.apps.find(x => x.id === id), late = ap?.docsDueAt?.toDate && ap.docsDueAt.toDate() < new Date() && n("approved") < need();
      return [nm(a), cell, tg, ap?.docsDue ? esc(ap.docsDue) + (ap.docsForfeited ? "<br>" + tag("Forfeited") : late ? "<br>" + tag("Overdue") : "") : "-", btn("dview", id, "View documents") + (ap?.result?.status === "passed" ? btn("ddl", id, "Set deadline", "alt") : "")];
    }), ["Submitted", "Correction", "Rejected", "Declined", "Approved"]));
  },
  ann() {
    return `<p><button class="btn" data-a="newann">+ New announcement</button></p>` + card("Announcements", table(["Title", "Date", "Status", "Actions"], S.ann.map(n => [`<b>${esc(n.title)}</b><br><small>${esc(n.body)}</small>`, when(n.ts), tag(n.status === "published" ? "Published" : "Archived"), btn("editann", n.id, "Edit", "alt") + btn("togann", n.id, n.status === "published" ? "Archive" : "Publish")])));
  },
  renew() {
    const t = curTerm(), ST = { submitted: "Submitted", approved: "Renewed", probation: "Probation", ended: "Ended", returned: "Returned" };
    const missing = S.sapps.filter(a => a.status === "approved" && renewalOpen(S.apps.find(x => x.id === a.uid)?.exam?.form, a.createdAt?.seconds ? new Date(a.createdAt.seconds * 1000) : null) && !S.ren.some(r => r.id === a.uid + "_" + t.id));
    return card("Renewal requests", `<p class="note">Scholars send their grade report every semester. If the verified GWA is at least the scholarship's minimum, the scholarship is renewed. If it is lower, the scholar goes on probation for one semester. A second low GWA ends the scholarship and returns the slot.</p>`
      + table(["Scholar", "Term", "GWA typed", "Grade report", "Status", "Action"], S.ren.map(r => [`<b>${esc(r.name)}</b><br><small>${esc(r.email)}</small>`, esc(r.termLabel), esc(r.gwa) + "%" + `<br><small>${esc(r.failed ?? 0)} failed subject(s)</small>`,
        `<a href="#" data-file="${esc(r.file?.path || "")}" data-doc="${esc(r.id)}">${esc(r.file?.name || "Open")}</a>`,
        tag(ST[r.status] || r.status) + (r.verifiedGwa ? `<br><small>Verified ${esc(r.verifiedGwa)}%</small>` : "") + (r.note ? `<br><small>${esc(r.note)}</small>` : ""),
        r.status === "submitted" ? btn("rview", r.id, "Review") + btn("rret", r.id, "Return", "alt") : ""]), ["Submitted", "Renewed", "Probation", "Ended", "Returned"]))
      + card("Not yet submitted · " + t.label, missing.length ? `<ul class="plain">${missing.map(a => `<li><b>${esc(a.name)}</b> <small>${esc(a.email)} · ${esc(a.schoName)}${a.probation ? " · on probation" : ""}</small></li>`).join("")}</ul>` : `<p class="note">Every active scholar has sent a renewal for this semester.</p>`);
  },
  people() {
    return card("Applicants", table(["Applicant", "Email", "Stage", "Action"], S.apps.map(a => [nm(a), esc(a.email), a.result.published ? "Documents" : a.schedule ? "Exam" : a.exam.status === "rejected" ? "Rejected" : a.exam.status === "approved" ? "Approved" : "Pending review", btn("hist", a.id, "History", "alt")])));
  },
};

/* ---------- audit + review helpers ---------- */
const paidOf = id => (S.pay || []).filter(p => p.appId === id).reduce((n, p) => n + (+p.amount || 0), 0);
const ENROLL_MAX = 3; /* keep in sync with enroll.js and firestore.rules */
const aud = (action, targetType, targetId, summary, o = {}) =>
  logAudit({ action, targetType, targetId, summary, role: "admin", ...o }).catch(e => console.warn("Audit not written:", e));
const SLOT_CAP = 30; /* keep in sync with dashboard.js and firestore.rules */
const slotKey = (d, t, l) => `${d}_${String(t).replace(":", "")}_${String(l).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
/* Add or remove one seat in a batch. Removing only happens when the seat really exists. */
const stageSeat = (batch, s, delta) => {
  if (!s?.date) return;
  const key = slotKey(s.date, s.time, s.loc);
  if (delta < 0 && !((S.slots || {})[key]?.count > 0)) return;
  batch.set(doc(db, "examSlots", key), { date: s.date, time: s.time, location: s.loc || "", count: increment(delta) }, { merge: true });
};
async function moveSeat(A, to) {
  const batch = writeBatch(db);
  if (A.seat) stageSeat(batch, schedOf(A), -1);
  stageSeat(batch, to, 1);
  await batch.commit();
}
async function releaseSeatOf(A) {
  if (!A.seat) return;
  try { const batch = writeBatch(db); stageSeat(batch, schedOf(A), -1); await batch.commit(); } catch (e) { console.warn("Seat not released:", e.code || e.message); }
}
const dueAt = d => Timestamp.fromDate(new Date(d + "T23:59:59"));
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const wkend = iso => [0, 6].includes(new Date(iso + "T00:00:00").getDay());
const flat = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/\./g, "_"), v]));
const FLD = [["name", "Name"], ["provider", "Provider"], ["description", "Description"], ["maxIncome", "Max income"], ["slots", "Slots"], ["amount", "Amount per semester"], ["deadline", "Deadline"]];
const diff = (o, n) => [...FLD.map(([k, l]) => [l, o[k], n[k]]), ...[25, 50, 75, 100].map(p => [`GWA for ${p}%`, tiersOf(o)["t" + p], n.tiers["t" + p]])]
  .map(([l, x, y]) => [l, String(x || ""), String(y || "")]).filter(([, x, y]) => x !== y);

async function loadAudit() {
  try { S.audit = (await getDocs(query(collection(db, "auditLogs"), orderBy("ts", "desc"), limit(500)))).docs.map(d => ({ id: d.id, ...d.data() })); }
  catch (e) { console.error(e); S.audit = []; toast("Could not load the audit log: " + (e.code || e.message)); }
}

function exportAudit() {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Time", "Actor", "Role", "Action", "Target type", "Target id", "Summary", "Reason"], ...(S.audit || []).map(x =>
    [x.ts?.seconds ? new Date(x.ts.seconds * 1000).toISOString() : "", x.actorEmail, x.actorRole, x.action, x.targetType, x.targetId, x.summary, x.reason])];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = "avenza-audit-" + new Date().toISOString().slice(0, 10) + ".csv"; a.click(); URL.revokeObjectURL(a.href);
  aud("audit.exported", "auditLog", "csv", `Exported ${(S.audit || []).length} entries`);
}

/* Payout: the admin records money already sent. The student gets a notification and an email. */
async function sendPayout(appId) {
  const x = S.sapps.find(v => v.id === appId);
  if (!x || x.status !== "approved") { toast("Only approved applications can receive a payout."); return; }
  const prior = (S.pay || []).filter(p => p.appId === appId);
  let u = {}; try { u = (await getDoc(doc(db, "users", x.uid))).data() || {}; } catch (e) { console.warn(e); }
  const bankHtml = u.bankName && u.accountNumber
    ? `<dl class="sum"><dt>Send to bank</dt><dd>${esc(u.bankName)}</dd><dt>Account name</dt><dd>${esc(u.accountName)}</dd><dt>Account number</dt><dd>${esc(u.accountNumber)}</dd></dl>`
    : `<p class="note warn">${esc(x.name)} has not added bank details yet. Ask the student to add them in Profile first.</p>`;
  const sch0 = S.schos.find(v => v.id === x.schoId), amt = amountText(sch0, x.form?.coverage ?? (sch0 ? coverage(sch0, x.form?.gwa) : 0));
  const pct = x.form?.coverage ?? (sch0 ? coverage(sch0, x.form?.gwa) : 0), amtNum = sch0?.amount && pct ? Math.round(+sch0.amount * pct) / 100 : "";
  const amtHtml = amt ? `<p class="note good">Scholarship amount: <b>${esc(amt)}</b> (${esc(coverText(x.form?.coverage ?? 0))}).</p>` : "";
  const coverHtml = u.level
    ? `<dl class="sum"><dt>Level</dt><dd>${esc(levelText(u))}</dd><dt>Scholarship coverage</dt><dd>${esc(durText(u) || "-")}</dd></dl>${lastBase(u) && syStart() > lastBase(u) ? `<p class="note warn">This student's course should already be finished (${esc(durText(u).split("until ")[1] || "")}). Check before sending.</p>` : ""}`
    : "";
  const r = await ask("Send payout to " + x.name, [], "Review", `<p class="note">Use this after you have already sent the money by bank transfer. Avenza does not transfer money itself. It records the payout and tells the student.</p>
    ${amtHtml}${coverHtml}${bankHtml}
    ${prior.length ? `<p class="note warn">${esc(peso(paidOf(appId)))} was already sent for this application (${prior.length} payout${prior.length === 1 ? "" : "s"}).</p>` : ""}
    <label>Amount (₱)${amtNum ? " · filled in from the scholarship, you can change it" : ""}<input name="amount" type="number" min="1" max="1000000" step="0.01" value="${amtNum}" required></label>
    <label>How it was sent<input name="method" value="Bank transfer" readonly></label>
    <label>Reference number<input name="ref" maxlength="60" required></label>
    <label>Note (optional)<textarea name="note" rows="2" maxlength="200"></textarea></label>`);
  if (!r) return;
  const amount = Math.round(parseFloat(r.amount) * 100) / 100, ref = String(r.ref).trim(), note = String(r.note || "").trim(), method = r.method;
  if (!(amount > 0 && amount <= 1000000)) { toast("Enter an amount between ₱1 and ₱1,000,000."); return; }
  if (!ref) { toast("Enter the reference number."); return; }
  if (!await ask("Are you sure you want to send this payout?", [], "Yes, send", `<dl class="sum"><dt>Student</dt><dd>${esc(x.name)}</dd><dt>Scholarship</dt><dd>${esc(x.schoName)}</dd><dt>Amount</dt><dd><b>${esc(peso(amount))}</b></dd><dt>Method</dt><dd>${esc(method)}</dd><dt>Reference</dt><dd>${esc(ref)}</dd></dl>
    <p class="note warn">${esc(x.name)} is notified and emailed right away. A payout cannot be edited afterwards.</p>`)) return;
  const now = serverTimestamp(), batch = writeBatch(db), ref0 = doc(collection(db, "payouts"));
  const msg = `Good news! Your scholarship payout of ${peso(amount)} has been sent via ${method} (reference ${ref}). Please check it and press Confirm received in Avenza once it arrives.`;
  batch.set(ref0, { uid: x.uid, email: x.email, name: x.name, appId, schoId: x.schoId, schoName: x.schoName, amount, method, ref, note, status: "sent", sentBy: S.u.email, sentByUid: S.u.uid, sentAt: now });
  batch.set(doc(collection(db, "notifications")), { uid: x.uid, text: msg, ts: now });
  stageAudit(batch, { action: "payout.sent", targetType: "payout", targetId: ref0.id, summary: `${x.name}: ${peso(amount)} via ${method} (ref ${ref})`.slice(0, 300), after: { amount, method, ref }, role: "admin" });
  try { await batch.commit(); mailIt(x.email, msg); await load(); toast("Payout recorded. The student was notified."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was saved."); }
}

function exportPayouts() {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Sent", "Student", "Email", "Scholarship", "Amount", "Method", "Reference", "Note", "Status", "Sent by"], ...(S.pay || []).map(p =>
    [p.sentAt?.seconds ? new Date(p.sentAt.seconds * 1000).toISOString() : "", p.name, p.email, p.schoName, p.amount, p.method, p.ref, p.note, p.status, p.sentBy])];
  const el = document.createElement("a");
  el.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  el.download = "avenza-payouts-" + new Date().toISOString().slice(0, 10) + ".csv"; el.click(); URL.revokeObjectURL(el.href);
  aud("payouts.exported", "payout", "csv", `Exported ${(S.pay || []).length} payouts`);
}

/* Enrollment review: details and ID documents side by side, then approve or decline. */
function reviewEnroll(id) {
  const e = S.enr.find(x => x.id === id); if (!e) return;
  const f = e.form || {}, row = (l, v) => `<dt>${l}</dt><dd>${esc(v || "-")}</dd>`, pending = e.status === "pending", locked = e.status === "declined" && (e.attempt || 1) >= ENROLL_MAX + (e.bonus || 0);
  const d = document.createElement("dialog"); d.className = "wide";
  d.innerHTML = `<div class="dlg"><h3>Enrollment review</h3>
    <div class="cols2"><div><h4>Personal</h4><dl class="sum">${row("Name", f.name)}${row("Birthdate", f.birthdate)}${row("Mobile", f.phone)}${row("Address", f.address)}</dl>
    <h4>Household</h4><dl class="sum">${row("Annual income", f.income ? "₱" + (+f.income).toLocaleString() : "")}${row("Guardian", f.guardian)}${row("Guardian mobile", f.guardianPhone)}</dl></div>
    <div><h4>Academic</h4><dl class="sum">${row("School", f.school)}${row("Strand", f.strand)}${row("LRN", f.lrn)}${row("High school", BACKGROUNDS[f.background])}${row("Course", f.course)}${row("Level", levelText(f))}${row("Scholarship coverage", durText(f))}${row("GWA", f.gwa ? f.gwa + "%" : "")}</dl>
    <h4>Documents</h4><ul class="plain files">${(e.files || []).map(x => `<li><a href="#" data-file="${esc(x.path)}" data-doc="${esc(e.id)}">${esc(x.label)}</a> <small>${esc(x.name)}</small></li>`).join("") || "<li>No files</li>"}</ul></div></div>
    ${pending ? "" : `<p class="note">${esc(cap(e.status))}${e.reviewedBy ? " by " + esc(e.reviewedBy) : ""}${e.reason ? ". Reason: " + esc(e.reason) : ""}</p>`}
    <div class="acts"><button class="alt" data-x="close">Close</button>${pending ? `<button class="bad" data-x="declined">Decline</button><button data-x="approved">Approve</button>` : ""}${locked ? `<button data-x="bonus">Allow another attempt</button>` : ""}</div></div>`;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", async ev => {
    const b = ev.target.closest("[data-x]"); if (!b) return;
    if (b.dataset.x === "close") { d.close(); return; }
    if (b.dataset.x === "bonus") {
      if (!await ask("Are you sure you want to allow another attempt?", [], "Yes, allow", `<p class="note">${esc(f.name)} used all ${ENROLL_MAX + (e.bonus || 0)} enrollment attempts. This gives one more.</p>`)) return;
      d.close(); grantAttempt(e); return;
    }
    if (b.dataset.x === "approved") {
      if (!await ask("Are you sure you want to approve " + f.name + "?", [], "Yes, approve", `<p class="note">This verifies their details and unlocks the student portal.</p><dl class="sum"><dt>GWA typed by student</dt><dd>${esc(f.gwa)}%</dd><dt>Annual income typed by student</dt><dd>₱${(+f.income || 0).toLocaleString()}</dd></dl><label class="chk"><input type="checkbox" required> I compared this GWA with the uploaded grade report and they match.</label>${(e.files || []).some(x => x.key === "incomeProof") ? `<label class="chk"><input type="checkbox" required> I compared this annual income with the uploaded income proof and they match.</label>` : `<p class="note warn">No income proof was uploaded with this enrollment (older submission).</p><label class="chk"><input type="checkbox" required> I accept this enrollment without income proof.</label>`}`)) return;
      d.close(); decideEnroll(e, "approved", "");
    } else {
      const r = await ask("Decline enrollment", [{ k: "r", label: "Reason (required, the student will see it)", area: 1, req: 1 }], "Continue");
      if (!r) return;
      const why = r.r.trim();
      if (!await ask("Are you sure you want to decline this enrollment?", [], "Yes, decline", `<p class="note warn">${esc(f.name)} will see this reason:</p><blockquote>${esc(why)}</blockquote>`)) return;
      d.close(); decideEnroll(e, "declined", why);
    }
  });
  d.showModal();
}

/* Gives a locked-out student one more enrollment attempt. */
async function grantAttempt(e) {
  const f = e.form || {}, now = serverTimestamp(), batch = writeBatch(db), msg = "The scholarship office gave you one more enrollment attempt. Please fix your enrollment and submit it again.";
  batch.update(doc(db, "enrollments", e.id), { bonus: (e.bonus || 0) + 1 });
  stageAudit(batch, { action: "enrollment.attempt_granted", targetType: "enrollment", targetId: e.id, summary: `${f.name}: one more enrollment attempt`, before: { allowed: ENROLL_MAX + (e.bonus || 0) }, after: { allowed: ENROLL_MAX + (e.bonus || 0) + 1 }, role: "admin" });
  batch.set(doc(collection(db, "notifications")), { uid: e.id, text: msg, ts: now });
  try { await batch.commit(); mailIt(e.email, msg); await load(); toast("One more attempt granted."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message)); }
}

/* One atomic write: decision + verified profile + audit entry + notification. */
async function decideEnroll(e, status, reason) {
  const f = e.form || {}, now = serverTimestamp(), batch = writeBatch(db);
  const msg = status === "approved" ? "Your enrollment was approved. You can now use Avenza." : "Your enrollment was declined. Reason: " + reason + " Please fix it and resubmit.";
  batch.update(doc(db, "enrollments", e.id), { status, reason, reviewedBy: S.u.email, reviewedByUid: S.u.uid, reviewedAt: now });
  if (status === "approved") batch.set(doc(db, "users", e.id), { name: f.name, phone: f.phone, address: f.address, school: f.school, strand: f.strand, course: f.course, birthdate: f.birthdate, gwa: f.gwa, income: f.income, ...(f.level ? { level: f.level, courseYears: f.courseYears ?? "", levelSY: f.levelSY ?? null } : {}), gwaVerified: true, verified: true, verifiedAt: now }, { merge: true });
  stageAudit(batch, { action: "enrollment." + status, targetType: "enrollment", targetId: e.id, summary: `${f.name}: enrollment ${status}`, reason, before: { status: e.status }, after: status === "approved" ? { status, gwa: f.gwa, gwaChecked: true } : { status }, role: "admin" });
  batch.set(doc(collection(db, "notifications")), { uid: e.id, text: msg, ts: now });
  try { await batch.commit(); mailIt(e.email, msg); await load(); toast("Enrollment " + status + "."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was changed."); }
}

/* Profile change review: current value, requested value, reason and proof. */
function reviewChange(id) {
  const c = S.chg.find(x => x.id === id); if (!c) return;
  const row = (l, v) => `<dt>${l}</dt><dd>${esc(v || "-")}</dd>`, pending = c.status === "pending";
  const d = document.createElement("dialog");
  d.innerHTML = `<div class="dlg"><h3>Change request</h3>
    <dl class="sum">${row("Student", c.name)}${row("Detail", c.label)}${row("Current value", c.oldValue)}${row("Requested value", c.newValue)}${row("Reason", c.reason)}</dl>
    <h4>Proof</h4><ul class="plain files">${(c.files || []).map(x => `<li><a href="#" data-file="${esc(x.path)}" data-doc="${esc(c.id)}">${esc(x.label)}</a> <small>${esc(x.name)}</small></li>`).join("") || "<li>No proof attached</li>"}</ul>
    ${pending ? "" : `<p class="note">${esc(cap(c.status))}${c.reviewedBy ? " by " + esc(c.reviewedBy) : ""}${c.decision ? ". Reason: " + esc(c.decision) : ""}</p>`}
    <div class="acts"><button class="alt" data-x="close">Close</button>${pending ? `<button class="bad" data-x="declined">Decline</button><button data-x="approved">Approve</button>` : ""}</div></div>`;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", async ev => {
    const b = ev.target.closest("[data-x]"); if (!b) return;
    if (b.dataset.x === "close") { d.close(); return; }
    if (b.dataset.x === "approved") {
      const proof = (c.files || []).length ? `<label class="chk"><input type="checkbox" required> I opened the proof and it supports this change.</label>` : `<p class="note warn">No proof was attached.</p>`;
      if (!await ask(`Are you sure you want to change ${c.label} to "${c.newValue}"?`, [], "Yes, approve", proof)) return;
      d.close(); decideChange(c, "approved", "");
    } else {
      const r = await ask("Decline change request", [{ k: "r", label: "Reason (required, the student will see it)", area: 1, req: 1 }], "Continue");
      if (!r) return;
      const why = r.r.trim();
      if (!await ask("Are you sure you want to decline this request?", [], "Yes, decline", `<p class="note warn">${esc(c.name)} will see this reason:</p><blockquote>${esc(why)}</blockquote>`)) return;
      d.close(); decideChange(c, "declined", why);
    }
  });
  d.showModal();
}

async function decideChange(c, status, reason) {
  const now = serverTimestamp(), batch = writeBatch(db);
  const msg = status === "approved" ? `Your request was approved. Your ${c.label} is now updated.` : `Your request to change ${c.label} was declined. Reason: ${reason}`;
  batch.update(doc(db, "changeRequests", c.id), { status, decision: reason, reviewedBy: S.u.email, reviewedByUid: S.u.uid, reviewedAt: now });
  if (status === "approved") batch.set(doc(db, "users", c.uid), { [c.field]: c.field === "gwa" ? +c.newValue : c.newValue }, { merge: true });
  stageAudit(batch, { action: "profile_change." + status, targetType: "changeRequest", targetId: c.id, summary: `${c.name}: ${c.label} ${c.oldValue} → ${c.newValue}`.slice(0, 300), reason,
    before: { [c.field]: c.oldValue }, after: status === "approved" ? { [c.field]: c.newValue } : { status }, role: "admin" });
  batch.set(doc(collection(db, "notifications")), { uid: c.uid, text: msg, ts: now });
  try { await batch.commit(); mailIt(c.email, msg); await load(); toast("Request " + status + "."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was changed."); }
}

function render() {
  $("ptitle").textContent = TITLES[page];
  $("nav").innerHTML = navHtml();
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("on", b.dataset.p === page));
  $("view").innerHTML = pages[page]();
}

/* Pass or fail is published immediately. The scholarship itself comes later, when the documents are verified (see autoScholar). */
async function recordResult(A, res, due) {
  const f = A.exam.form || {}, now = serverTimestamp(), batch = writeBatch(db), passed = res === "passed";
  const msg = passed
    ? "Your exam result is out: you passed. Upload your documents on or before " + due + "." + (f.schoName ? ` Once the admin verifies them, you automatically become a scholar of ${f.schoName} if you qualify.` : "")
    : "Your exam result is out: you did not pass. Check Application Status.";
  batch.update(doc(db, "applications", A.id), { "result.status": res, "result.published": true, ...(passed ? { docsDue: due, docsDueAt: dueAt(due) } : {}), history: arrayUnion(entry(S.u.email, "Exam result published: " + res)) });
  batch.set(doc(collection(db, "notifications")), { uid: A.id, text: msg, ts: now });
  stageAudit(batch, { action: "exam_result.published", targetType: "application", targetId: A.id, summary: `${A.name}: ${res}`, after: { result: res }, role: "admin" });
  try { await batch.commit(); mailIt(A.email, msg); await load(); toast("Result published: " + res + "."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was changed."); }
}

/* When every required document is approved, a student who passed becomes a scholar automatically
   for the scholarship chosen in the exam application, if qualified, a slot is free and no other scholarship is active. */
async function autoScholar(uid) {
  const A = S.apps.find(x => x.id === uid); if (!A || A.result?.status !== "passed" || !A.result.published || A.docsForfeited) return;
  const f = A.exam.form || {}, s = f.schoId ? S.schos.find(x => x.id === f.schoId) : null; if (!s) return;
  if (S.sapps.some(y => y.uid === uid && y.status !== "rejected")) return;
  const form = { gwa: +f.gwa, income: +f.income || 0, course: f.course || "", school: f.school || "", coverage: coverage(s, f.gwa) };
  const miss = meets(s, form), taken = S.sapps.filter(y => y.schoId === s.id && y.status === "approved").length, full = !!s.slots && taken >= s.slots;
  const scholar = !miss.length && !full, now = serverTimestamp(), batch = writeBatch(db);
  const msg = scholar ? `Your documents are verified. You qualified for ${s.name} (${coverText(form.coverage)}), so you are now a scholar. Add your bank account in Profile so you can receive your payouts.`
    : miss.length ? `Your documents are verified, but you did not meet the requirements for ${s.name} (${miss.join("; ")}). You can apply for another scholarship you qualify for in Browse Scholarships.` : `Your documents are verified, but all slots for ${s.name} are filled. You can apply for another scholarship in Browse Scholarships.`;
  if (scholar) {
    batch.set(doc(db, "scholarshipApps", `${uid}_${s.id}`), { uid, schoId: s.id, schoName: s.name, name: A.name, email: A.email, form, status: "approved", reason: "", auto: true, reviewedBy: "Automatic (documents verified)", createdAt: now, history: [entry("system", `Automatically approved for ${s.name} after the documents were verified`)] });
    batch.update(doc(db, "scholarships", s.id), { filled: taken + 1 });
    stageAudit(batch, { action: "scholarship_app.auto_approved", targetType: "scholarshipApp", targetId: `${uid}_${s.id}`, summary: `${A.name}: auto-approved for ${s.name}`.slice(0, 300), after: form, role: "admin" });
  }
  batch.set(doc(collection(db, "notifications")), { uid, text: msg, ts: now });
  try { await batch.commit(); mailIt(A.email, msg); } catch (er) { console.error(er); toast("Document saved, but the automatic scholarship step failed: " + (er.code || er.message)); }
}

/* Renewal decisions */
async function reviewRenewal(R, patch, msg, action) {
  const batch = writeBatch(db);
  batch.update(doc(db, "renewals", R.id), { ...patch, reviewedBy: S.u.email, reviewedAt: serverTimestamp() });
  batch.set(doc(collection(db, "notifications")), { uid: R.uid, text: msg, ts: serverTimestamp() });
  stageAudit(batch, { action, targetType: "renewal", targetId: R.id, summary: `${R.name}: ${R.termLabel} ${patch.status}`.slice(0, 300), role: "admin" });
  try { await batch.commit(); mailIt(R.email, msg); await load(); toast("Saved."); } catch (er) { console.error(er); toast("Failed: " + (er.code || er.message)); }
}
async function decideRenewal(R, g, note, failed = 0) {
  const s = S.schos.find(x => x.id === R.schoId), sa = S.sapps.find(x => x.uid === R.uid && x.schoId === R.schoId);
  if (!sa || sa.status !== "approved") { toast("This student is no longer an active scholar."); return; }
  const min = s ? tiersOf(s).t25 : 75, now = serverTimestamp(), batch = writeBatch(db);
  const fails = Math.max(0, Math.round(+failed || 0)), total = (sa.failedTotal || 0) + fails, over = total >= MAX_FAILED_SUBJECTS, low = g < min;
  /* Failing too many subjects ends the scholarship. A low GWA or any failed subject means probation; a second strike ends it. */
  const out = over ? "ended" : low ? (sa.probation ? "ended" : "probation") : fails > 0 ? "probation" : "approved";
  const msg = out === "approved" ? `Your scholarship was renewed for ${R.termLabel}. Verified GWA: ${g}%.`
    : out === "probation" ? (low ? `Your GWA (${g}%) is below the minimum of ${min}%.` : `You failed ${fails} subject${fails === 1 ? "" : "s"} this semester (${total} of ${MAX_FAILED_SUBJECTS} allowed in total).`) + " You are on probation for the next semester. Pass all subjects and keep your GWA at or above the minimum to keep your scholarship."
    : over ? `You have failed ${total} subjects in total, which reaches the limit of ${MAX_FAILED_SUBJECTS}, so your scholarship has ended.`
    : `Your GWA (${g}%) is still below the minimum of ${min}% after probation, so your scholarship has ended.`;
  batch.update(doc(db, "renewals", R.id), { status: out, verifiedGwa: g, verifiedFailed: fails, note, reviewedBy: S.u.email, reviewedAt: now });
  if (out === "approved") batch.update(doc(db, "scholarshipApps", sa.id), { probation: false, lastRenewal: R.term, failedTotal: total, "form.gwa": g, "form.coverage": s ? coverage(s, g) : 0 });
  else if (out === "probation") batch.update(doc(db, "scholarshipApps", sa.id), { probation: true, lastRenewal: R.term, failedTotal: total });
  else {
    batch.update(doc(db, "scholarshipApps", sa.id), { status: "ended", probation: false, failedTotal: total, reason: over ? `Failed ${total} subjects in total, limit ${MAX_FAILED_SUBJECTS} (${R.termLabel})` : `GWA ${g}% below ${min}% after probation (${R.termLabel})`, endedAt: now });
    if (s) batch.update(doc(db, "scholarships", s.id), { filled: S.sapps.filter(y => y.schoId === s.id && y.status === "approved" && y.id !== sa.id).length });
  }
  batch.set(doc(collection(db, "notifications")), { uid: R.uid, text: msg + (note ? " Note: " + note : ""), ts: now });
  stageAudit(batch, { action: "renewal." + out, targetType: "renewal", targetId: R.id, summary: `${R.name}: ${R.termLabel}, GWA ${g}, ${fails} failed, ${out}`.slice(0, 300), after: { gwa: g, min, failed: fails, failedTotal: total, out }, role: "admin" });
  try { await batch.commit(); mailIt(R.email, msg); await load(); toast(out === "approved" ? "Scholarship renewed." : out === "probation" ? "Scholar is now on probation." : "Scholarship ended and the slot was returned."); }
  catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was changed."); }
}

/* A scholar whose course years are over is marked completed automatically (checked when an admin opens the portal). */
let sweptC = false;
async function sweepCompleted() {
  if (sweptC) return; sweptC = true;
  const done = S.sapps.filter(a => a.status === "approved").filter(a => { const lb = lastBase(S.apps.find(x => x.id === a.uid)?.exam?.form); return lb && syStart() > lb; }).slice(0, 100);
  if (!done.length) return;
  const batch = writeBatch(db), ts = serverTimestamp(), ids = new Set(done.map(a => a.id)), msgs = [];
  done.forEach(a => {
    const msg = "Congratulations! You finished the course years covered by your scholarship, so your scholarship is now marked as completed.";
    msgs.push([a.email, msg]);
    batch.update(doc(db, "scholarshipApps", a.id), { status: "completed", completedAt: ts });
    batch.set(doc(collection(db, "notifications")), { uid: a.uid, text: msg, ts });
    stageAudit(batch, { action: "scholarship.completed", targetType: "scholarshipApp", targetId: a.id, summary: `${a.name}: scholarship completed`.slice(0, 300), role: "admin" });
  });
  [...new Set(done.map(a => a.schoId))].forEach(sid => { if (S.schos.some(x => x.id === sid)) batch.update(doc(db, "scholarships", sid), { filled: S.sapps.filter(y => y.schoId === sid && y.status === "approved" && !ids.has(y.id)).length }); });
  await batch.commit();
  msgs.forEach(([to, m]) => mailIt(to, m));
  await load(); toast(`${done.length} scholar${done.length === 1 ? "" : "s"} completed the scholarship.`);
}

/* Missed document deadline: the slot is forfeited automatically (checked whenever an admin opens the portal). */
let swept = false;
async function sweepOverdue() {
  if (swept) return; swept = true;
  const now = new Date();
  const due = S.apps.filter(a => a.result?.status === "passed" && a.result.published && !a.docsForfeited && a.docsDueAt?.toDate && a.docsDueAt.toDate() < now
    && dstat(a.id).filter(d => ["submitted", "approved"].includes(d.status)).length < need()).slice(0, 150);
  if (!due.length) return;
  const batch = writeBatch(db), ts = serverTimestamp(), msgs = [];
  due.forEach(a => {
    const msg = `You missed the deadline for submitting your documents (${a.docsDue}), so your scholarship slot was forfeited. Please contact the scholarship office if you need help.`;
    msgs.push([a.email, msg]);
    batch.update(doc(db, "applications", a.id), { docsForfeited: true, history: arrayUnion(entry("system", "Document deadline missed. Slot forfeited")) });
    batch.set(doc(collection(db, "notifications")), { uid: a.id, text: msg, ts });
    stageAudit(batch, { action: "documents.forfeited", targetType: "application", targetId: a.id, summary: `${a.name}: missed document deadline ${a.docsDue}`.slice(0, 300), role: "admin" });
  });
  await batch.commit();
  msgs.forEach(([to, m]) => mailIt(to, m));
  await load(); toast(`${due.length} applicant${due.length === 1 ? "" : "s"} missed the document deadline and were forfeited.`);
}

/* CSV downloads for exam day */
function dl(name, rows) {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`, el = document.createElement("a");
  el.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  el.download = `avenza-${name}-${todayIso()}.csv`; el.click(); URL.revokeObjectURL(el.href);
}
function exportSched() {
  const L = S.apps.filter(a => a.exam.status !== "rejected" && schedOf(a).date).sort((x, y) => (schedOf(x).date + schedOf(x).time).localeCompare(schedOf(y).date + schedOf(y).time));
  dl("exam-schedule", [["Date", "Time", "Location", "Student", "Email", "Application ID", "Status"], ...L.map(a => { const s = schedOf(a); return [s.date, s.time, s.loc, a.name, a.email, a.appId, s.confirmed ? "Scheduled" : "Pending approval"]; })]);
  aud("schedule.exported", "application", "csv", `Exported ${L.length} exam schedules`);
}
function exportResults() {
  const L = S.apps.filter(a => a.exam.status === "approved");
  dl("exam-results", [["Student", "Email", "Application ID", "School", "Course", "GWA", "Exam date", "Time", "Location", "Result", "Published"], ...L.map(a => { const s = schedOf(a), f = a.exam.form || {}; return [a.name, a.email, a.appId, f.school, f.course, f.gwa, s.date, s.time, s.loc, resStat(a), a.result.published ? "Yes" : "No"]; })]);
  aud("results.exported", "application", "csv", `Exported ${L.length} exam results`);
}

/* Write a change, log it in history, notify the student. Only reports success if the write worked. */
async function act(id, changes, log, note) {
  try {
    await updateDoc(doc(db, "applications", id), { ...changes, history: arrayUnion(entry(S.u.email, log)) });
    if (note) {
      await addDoc(collection(db, "notifications"), { uid: id, text: note, ts: serverTimestamp() });
      mailIt((S.apps.find(a => a.id === id) || {}).email, note);
    }
    aud("application.updated", "application", id, log, { after: flat(changes) });
    await load(); toast("Saved: " + log);
  } catch (e) { console.error(e); toast("Failed: " + (e.code || e.message) + ". Nothing was changed."); }
}
async function docAct(id, status, reason, note) {
  try {
    const d = S.docs.find(x => x.id === id);
    await updateDoc(doc(db, "documents", id), { status, reason, reviewedBy: S.u.email });
    const msg = note.replace("{n}", d.name) + (reason ? " Reason: " + reason : "");
    await addDoc(collection(db, "notifications"), { uid: d.uid, text: msg, ts: serverTimestamp() });
    mailIt((S.apps.find(a => a.id === d.uid) || {}).email, msg);
    await updateDoc(doc(db, "applications", d.uid), { history: arrayUnion(entry(S.u.email, `${d.name}: ${status}`)) });
    aud("document." + status, "document", id, `${d.name}: ${status}`, { reason });
    if (status === "approved" && S.docs.filter(x => x.uid === d.uid && x.status === "approved" && x.id !== id).length + 1 >= need()) await autoScholar(d.uid);
    await load(); toast("Saved.");
  } catch (e) { console.error(e); toast("Failed: " + (e.code || e.message)); }
}

async function sAct(x, status, reason) {
  try {
    await updateDoc(doc(db, "scholarshipApps", x.id), { status, reason, reviewedBy: S.u.email, history: arrayUnion(entry(S.u.email, `Scholarship application ${status}`)) });
    if (status === "approved" || x.status === "approved") { const s = S.schos.find(y => y.id === x.schoId); if (s) await updateDoc(doc(db, "scholarships", s.id), { filled: S.sapps.filter(y => y.schoId === s.id && (y.id === x.id ? status : y.status) === "approved").length }); }
    const msg = (status === "ended" ? `Your scholarship (${x.schoName}) has ended.` : `Your application for ${x.schoName} was ${status}.`) + (reason ? " Reason: " + reason : "");
    await addDoc(collection(db, "notifications"), { uid: x.uid, text: msg, ts: serverTimestamp() });
    mailIt(x.email, msg);
    aud("scholarship_app." + status, "scholarshipApp", x.id, `${x.name}: ${x.schoName} ${status}`, { reason });
    await load(); toast("Saved.");
  } catch (e) { console.error(e); toast("Failed: " + (e.code || e.message) + ". Nothing was changed."); }
}

document.addEventListener("input", e => {
  const root = $("view"), q = (root.querySelector(".ts")?.value || "").toLowerCase(), f = (root.querySelector(".tf")?.value || "").toLowerCase();
  if (!e.target.closest(".tools")) return;
  root.querySelectorAll("tbody tr").forEach(r => { const t = r.textContent.toLowerCase(); r.hidden = !(t.includes(q) && t.includes(f)); });
});

document.addEventListener("click", async e => {
  const n = e.target.closest("#nav [data-p]");
  if (n) { page = n.dataset.p; docUser = null; if (page === "audit") await loadAudit(); render(); return; }
  const fl = e.target.closest("[data-file]");
  if (fl) {
    e.preventDefault();
    const w = window.open("", "_blank"); if (w) w.opener = null;
    try {
      const url = fl.dataset.file ? await signedUrl(fl.dataset.file) : fl.dataset.url;
      if (!url) throw new Error("No file attached");
      if (w) w.location.href = url; else location.href = url;
      aud("document.viewed", "document", fl.dataset.doc || "", "Opened " + (fl.textContent || "a file"));
    } catch (er) { if (w) w.close(); toast("Could not open the file: " + er.message); }
    return;
  }
  const b = e.target.closest("[data-a]"); if (!b) return;
  const id = b.dataset.id, A = S.apps.find(x => x.id === id), k = b.dataset.a;
  if (k === "dview") { docUser = id; render(); scrollTo(0, 0); return; }
  if (k === "ddl") {
    const r = await ask("Document deadline · " + A.name, [{ k: "due", label: "Deadline for submitting documents", type: "date", v: A.docsDue || "", req: 1 }], "Save");
    if (r) act(id, { docsDue: r.due, docsDueAt: dueAt(r.due), docsForfeited: false }, "Document deadline set to " + r.due, `The deadline to submit your documents is ${r.due}.`);
    return;
  }
  if (k === "dback") { docUser = null; render(); return; }
  if (k === "enrview") { reviewEnroll(id); return; }
  if (k === "payout") { sendPayout(id); return; }
  if (k === "paycsv") { exportPayouts(); return; }
  if (k === "schedcsv") { exportSched(); return; }
  if (k === "rview" || k === "rret") {
    const R = S.ren.find(v => v.id === id); if (!R || R.status !== "submitted") return;
    if (k === "rret") {
      const r = await ask("Return renewal · " + R.name, [{ k: "r", label: "What should the student fix? (required)", area: 1, req: 1 }], "Return");
      if (r) await reviewRenewal(R, { status: "returned", note: r.r.trim() }, `Your renewal for ${R.termLabel} was returned: ${r.r.trim()}`, "renewal.returned");
      return;
    }
    const s = S.schos.find(x => x.id === R.schoId), sa = S.sapps.find(x => x.uid === R.uid && x.schoId === R.schoId), min = s ? tiersOf(s).t25 : 75;
    const r = await ask("Review renewal · " + R.name, [{ k: "gwa", label: "GWA shown in the grade report (%)", v: String(R.gwa), req: 1 }, { k: "failed", label: "Subjects failed or with INC in the grade report", v: String(R.failed ?? 0), req: 1 }, { k: "note", label: "Note to the student (optional)", area: 1 }], "Apply result",
      `<p class="note">${esc(R.termLabel)}. The student typed <b>${esc(R.gwa)}%</b> and <b>${esc(R.failed ?? 0)}</b> failed subject(s). Minimum GWA to keep the scholarship: <b>${min}%</b>. Failed subjects so far: <b>${sa?.failedTotal || 0} of ${MAX_FAILED_SUBJECTS}</b> (reaching ${MAX_FAILED_SUBJECTS} ends the scholarship).${sa?.probation ? " The student is already on probation, so a GWA below the minimum ends the scholarship." : ""}</p><p><a href="#" data-file="${esc(R.file?.path || "")}" data-doc="${esc(R.id)}">Open the grade report</a></p>`);
    if (!r) return;
    const g = +String(r.gwa).replace(",", ".");
    if (!(g >= 60 && g <= 100)) { toast("Enter a GWA between 60 and 100."); return; }
    const nf = +String(r.failed).trim();
    if (!(Number.isInteger(nf) && nf >= 0 && nf <= 30)) { toast("Enter the number of failed subjects (0 if none)."); return; }
    await decideRenewal(R, g, r.note.trim(), nf);
    return;
  }
  if (k === "rescsv") { exportResults(); return; }
  if (k === "recount") {
    const diffs = S.schos.map(s => [s, S.sapps.filter(y => y.schoId === s.id && y.status === "approved").length]).filter(([s, n]) => (+s.filled || 0) !== n);
    if (!diffs.length) { toast("Slot counts are already correct."); return; }
    if (!await ask("Recount slots?", [], "Yes, fix", `<p class="note">The count is set to the number of approved scholars.</p><ul class="plain">${diffs.map(([s, n]) => `<li>${esc(s.name)}: ${+s.filled || 0} → ${n}</li>`).join("")}</ul>`)) return;
    const batch = writeBatch(db); diffs.forEach(([s, n]) => batch.update(doc(db, "scholarships", s.id), { filled: n }));
    stageAudit(batch, { action: "scholarships.recounted", targetType: "scholarship", targetId: "all", summary: `Recounted slots for ${diffs.length} scholarships`, role: "admin" });
    try { await batch.commit(); await load(); toast("Slot counts fixed."); } catch (er) { console.error(er); toast("Failed: " + (er.code || er.message)); }
    return;
  }
  if (k === "xtra") {
    const r = await ask("Allow another exam attempt?", [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Allow", `<p class="note">${esc(A.name)} used all ${2 + (A.examBonus || 0)} exam attempts. This gives one more retake and is recorded in the audit log.</p>`);
    if (r) act(id, { examBonus: (A.examBonus || 0) + 1 }, "Extra exam attempt allowed: " + r.r.trim(), "The scholarship office allowed you one more exam attempt. Open Apply for Exam and press Apply to retake the exam.");
    return;
  }
  if (k === "sstop") {
    const x = S.sapps.find(v => v.id === id); if (!x || x.status !== "approved") return;
    const r = await ask("End scholarship · " + x.name, [{ k: "r", label: "Reason (required). Example: stopped studying, transferred, dropped out.", area: 1, req: 1 }], "Continue");
    if (r && await ask("Are you sure you want to end this scholarship?", [], "Yes, end it", `<p class="note warn">${esc(x.name)} stops receiving payouts, the slot is returned, and the student cannot apply again.</p>`)) sAct(x, "ended", r.r.trim());
    return;
  }
  if (k === "srevoke") {
    const x = S.sapps.find(v => v.id === id); if (!x || x.status !== "approved") return;
    const r = await ask("Revoke scholarship · " + x.name, [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Continue");
    if (r && await ask("Are you sure you want to revoke this scholarship?", [], "Yes, revoke", `<p class="note warn">${esc(x.name)} is removed as a scholar, the slot is returned and the student is notified.</p>`)) sAct(x, "rejected", "Scholarship revoked: " + r.r.trim());
    return;
  }
  if (k === "rsok" || k === "rsno") {
    const q = A?.reschedule; if (q?.status !== "pending") return;
    if (k === "rsno") {
      const r = await ask("Decline reschedule", [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Decline");
      if (r) act(id, { "reschedule.status": "declined", "reschedule.decision": r.r.trim() }, "Reschedule declined", "Your reschedule request was declined. Reason: " + r.r.trim());
      return;
    }
    if (wkend(q.examDate)) { toast("The requested date is a weekend. Decline it."); return; }
    const cur = schedOf(A), nxt = { date: q.examDate, time: q.examTime, loc: q.examLocation }, used = (S.slots || {})[slotKey(nxt.date, nxt.time, nxt.loc)]?.count || 0;
    if (!await ask("Approve reschedule?", [], "Yes, move", `<p class="note">${esc(A.name)}: ${esc(cur.date)} ${esc(cur.time)} → <b>${esc(nxt.date)} ${esc(nxt.time)}</b>, ${esc(nxt.loc)}.</p>${used >= SLOT_CAP ? `<p class="note warn">That slot already has ${SLOT_CAP} students.</p>` : ""}`)) return;
    const batch = writeBatch(db), msg = `Your reschedule request was approved. Your new exam is on ${nxt.date} at ${nxt.time}, ${nxt.loc}.`;
    if (A.seat) stageSeat(batch, cur, -1);
    stageSeat(batch, nxt, 1);
    batch.update(doc(db, "applications", id), { schedule: { ...(A.schedule || {}), date: nxt.date, time: nxt.time, location: nxt.loc, published: true }, "reschedule.status": "approved", reschedCount: (A.reschedCount || 0) + 1, seat: true, history: arrayUnion(entry(S.u.email, `Reschedule approved: ${nxt.date} ${nxt.time}, ${nxt.loc}`)) });
    batch.set(doc(collection(db, "notifications")), { uid: id, text: msg, ts: serverTimestamp() });
    stageAudit(batch, { action: "exam_schedule.rescheduled", targetType: "application", targetId: id, summary: `${A.name}: ${cur.date} ${cur.time} to ${nxt.date} ${nxt.time}`.slice(0, 300), before: cur, after: nxt, role: "admin" });
    try { await batch.commit(); mailIt(A.email, msg); await load(); toast("Schedule moved."); } catch (er) { console.error(er); toast("Failed: " + (er.code || er.message) + ". Nothing was changed."); }
    return;
  }
  if (k === "chgview") { reviewChange(id); return; }
  if (k === "auditcsv") { exportAudit(); return; }
  if (k === "approve") {
    const f = A.exam.form || {};
    if (f.examDate) {
      if (wkend(f.examDate)) { toast("The chosen date is a weekend. Reject it and ask the student to pick a weekday."); return; }
      let loc = String(f.examLocation || "").trim();
      const r = await ask("Approve application", loc ? [] : [{ k: "location", label: "Exam location (the student did not choose one)", req: 1 }], "Approve", `<p class="note">${esc(A.name)} chose <b>${esc(f.examDate)} · ${esc(f.examTime)}</b>${loc ? " at <b>" + esc(loc) + "</b>" : ""}. Approving confirms this schedule and notifies the student.</p>`);
      if (r) { if (!loc) loc = r.location.trim(); act(id, { "exam.status": "approved", "exam.reason": "", schedule: { date: f.examDate, time: f.examTime, location: loc, notes: "", published: true } }, `Exam application approved. Schedule ${f.examDate} ${f.examTime}, ${loc}`, `Your examination application was approved. Your exam is on ${f.examDate} at ${f.examTime}, ${loc}.`); }
    } else if (await ask("Are you sure you want to approve this application?", [], "Yes, approve")) act(id, { "exam.status": "approved", "exam.reason": "" }, "Exam application approved", "Your examination application was approved. Your schedule will be posted soon.");
  }
  if (k === "reject") { const r = await ask("Reject application", [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Continue"); if (r && await ask("Are you sure you want to reject this application?", [], "Yes, reject", `<p class="note warn">The student will see: ${esc(r.r.trim())}</p>`)) { await releaseSeatOf(A); act(id, { "exam.status": "rejected", "exam.reason": r.r.trim(), seat: false }, "Exam application rejected", "Your examination application was rejected. Reason: " + r.r.trim()); } }
  if (k === "sched") { const v = A.schedule || {}, r = await ask("Exam schedule · " + A.name, [{ k: "date", label: "Date", type: "date", v: v.date, req: 1 }, { k: "time", label: "Time", type: "time", v: v.time, req: 1 }, { k: "location", label: "Location / meeting link", v: v.location, req: 1 }, { k: "notes", label: "Instructions", area: 1, v: v.notes }], "Review"); if (r && wkend(r.date)) { toast("The exam is not held on Saturday or Sunday."); return; } if (r && await ask(A.schedule ? "Are you sure you want to change the exam schedule?" : "Are you sure you want to publish the exam schedule?", [], "Yes, publish", `<p class="note">${esc(A.name)} will be notified.</p><dl class="sum"><dt>Date</dt><dd>${esc(r.date)}</dd><dt>Time</dt><dd>${esc(r.time)}</dd><dt>Location</dt><dd>${esc(r.location)}</dd></dl>`)) { if (A.schedule && slotKey(A.schedule.date, A.schedule.time, A.schedule.location) !== slotKey(r.date, r.time, r.location)) await moveSeat(A, { date: r.date, time: r.time, loc: r.location }); act(id, { schedule: { ...r, published: true }, ...(A.schedule ? { seat: true } : {}) }, A.schedule ? "Exam schedule changed" : "Exam schedule published", A.schedule ? "Your exam schedule was changed. Check Application Status." : "Your exam schedule is published. Check Application Status."); } }
  if (k === "pass" || k === "fail") {
    const pass = k === "pass", def = new Date(Date.now() + (+S.set.docDays || 7) * 864e5).toISOString().slice(0, 10);
    const r = await ask(`Record ${pass ? "PASS" : "FAIL"} for ${A.name}?`, pass ? [{ k: "due", label: "Deadline for submitting documents", type: "date", v: def, req: 1 }] : [], "Yes, record", `<p class="note warn">The result is published right away and the student is notified.${pass ? " The student can then upload documents until the deadline." : ""}</p>`);
    if (!r) return;
    if (pass && r.due < todayIso()) { toast("The deadline cannot be in the past."); return; }
    recordResult(A, pass ? "passed" : "failed", r.due);
  }
  if (k === "pubres" && await ask("Are you sure you want to publish the result for " + A.name + "?", [], "Yes, publish", `<p class="note warn">The student is notified and can see it right away.</p>`)) act(id, { "result.published": true }, "Exam result published", A.result.status === "passed" ? "Your exam result is out: you passed. Document submission is now open." : "Your exam result is out. Check Application Status.");
  if (k === "dok" && await ask("Are you sure you want to approve this document?", [], "Yes, approve")) docAct(id, "approved", "", "Document approved: {n}.");
  if (k === "dfix") { const r = await ask("Request correction", [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Continue"); if (r && await ask("Are you sure you want to request a correction?", [], "Yes, send", `<p class="note warn">The student will see: ${esc(r.r.trim())}</p>`)) docAct(id, "correction", r.r.trim(), "Correction requested for {n}."); }
  if (k === "hist") ask("History · " + A.name, [], "", `<ul class="plain">${[...A.history].reverse().map(h => `<li>${esc(h.text)}<br><small>${new Date(h.t).toLocaleString()} · ${esc(h.by)}</small></li>`).join("")}</ul>`);
  if (k === "newsch" || k === "editsch") {
    const s = S.schos.find(x => x.id === id) || {};
    const r = await ask(s.id ? "Edit scholarship" : "New scholarship", [
      { k: "name", label: "Scholarship name", v: s.name, req: 1 },
      { k: "provider", label: "Provider / sponsor", v: s.provider },
      { k: "description", label: "Description", v: s.description, area: 1, req: 1 },
      { k: "t25", label: "Minimum GWA for 25% (financial assistance)", type: "number", v: tiersOf(s).t25, req: 1 },
      { k: "t50", label: "Minimum GWA for 50% (half scholarship)", type: "number", v: tiersOf(s).t50, req: 1 },
      { k: "t75", label: "Minimum GWA for 75% (three-quarter)", type: "number", v: tiersOf(s).t75, req: 1 },
      { k: "t100", label: "Minimum GWA for 100% (full scholarship)", type: "number", v: tiersOf(s).t100, req: 1 },
      { k: "maxIncome", label: "Max annual household income ₱ (blank = none)", v: s.maxIncome || "" },
      { k: "slots", label: "Number of slots (blank = unlimited)", v: s.slots || "" },
      { k: "amount", label: "Amount ₱ per semester at 100% coverage (blank = not shown)", v: s.amount || "" },
      { k: "deadline", label: "Deadline", type: "date", v: s.deadline }
    ], "Save", `<p class="note">To give only a full scholarship, set all four GWA levels to the same number. Example: 92, 92, 92, 92 means a student needs a GWA of 92 to get the 100% grant, and anyone below 92 is not eligible. This number is also the minimum GWA a scholar must keep every semester.</p>`);
    if (r) {
      const tr = { t25: +r.t25, t50: +r.t50, t75: +r.t75, t100: +r.t100 }, tv = Object.values(tr);
      if (tv.some(v => !(v >= 0 && v <= 100)) || tv.some((v, i) => i && v < tv[i - 1])) { toast("GWA levels must be between 0 and 100 and go up: 25% ≤ 50% ≤ 75% ≤ 100%."); return; }
      const data = { name: r.name.trim(), provider: r.provider.trim(), description: r.description.trim(), minGwa: tr.t25, tiers: tr, maxIncome: +r.maxIncome || 0, courses: [], slots: +r.slots || 0, amount: +r.amount || 0, deadline: r.deadline || "" };
      const ch = s.id ? diff(s, data) : [];
      if (s.id && !ch.length) { toast("No changes to save."); return; }
      const detail = s.id ? `<ul class="plain">${ch.map(c => `<li><b>${esc(c[0])}</b>: ${esc(c[1] || "none")} → ${esc(c[2] || "none")}</li>`).join("")}</ul>` : `<p class="note">${esc(data.name)}: ${esc(reqText(data))}. It opens to students immediately.</p>`;
      if (!await ask(s.id ? "Are you sure you want to save these changes?" : "Are you sure you want to publish this scholarship?", [], "Yes, confirm", detail)) return;
      try {
        let sid = id;
        if (s.id) await updateDoc(doc(db, "scholarships", id), data); else sid = (await addDoc(collection(db, "scholarships"), { ...data, status: "open", createdAt: serverTimestamp() })).id;
        aud(s.id ? "scholarship.updated" : "scholarship.created", "scholarship", sid, data.name, { before: s.id ? Object.fromEntries(ch.map(c => [c[0], c[1]])) : null, after: s.id ? Object.fromEntries(ch.map(c => [c[0], c[2]])) : data });
        await load(); toast("Scholarship saved.");
      } catch (er) { toast("Failed: " + (er.code || er.message)); }
    }
  }
  if (k === "togsch") {
    const s = S.schos.find(x => x.id === id), to = s.status === "open" ? "closed" : "open";
    if (!await ask(`Are you sure you want to ${to === "closed" ? "close" : "reopen"} "${s.name}"?`, [], "Yes, confirm", `<p class="note">${to === "closed" ? "Students will no longer be able to apply." : "Students will be able to apply again."}</p>`)) return;
    try { await updateDoc(doc(db, "scholarships", id), { status: to }); aud("scholarship." + (to === "closed" ? "closed" : "reopened"), "scholarship", id, s.name, { before: { status: s.status }, after: { status: to } }); await load(); toast("Updated."); } catch (er) { toast("Failed: " + (er.code || er.message)); }
  }
  if (k === "sok") {
    const x = S.sapps.find(y => y.id === id), s = S.schos.find(y => y.id === x.schoId);
    const full = s?.slots && S.sapps.filter(y => y.schoId === x.schoId && y.status === "approved").length >= s.slots;
    if (full) { toast("All " + s.slots + " slots are filled. No more approvals."); return; }
    const miss = s ? meets(s, x.form) : [];
    const warn = `<p class="note good">Coverage: ${esc(coverFull(s, x.form.coverage ?? (s ? coverage(s, x.form.gwa) : 0)))}</p>` + (full ? `<p class="note">All ${s.slots} slots are already filled.</p>` : "") + (miss.length ? `<p class="note">Does not meet: ${esc(miss.join("; "))}.</p>` : "");
    if (await ask("Are you sure you want to approve " + x.name + " for " + x.schoName + "?", [], "Yes, approve", warn)) sAct(x, "approved", "");
  }
  if (k === "sno") { const x = S.sapps.find(y => y.id === id), r = await ask("Reject application", [{ k: "r", label: "Reason (required)", area: 1, req: 1 }], "Continue"); if (r && await ask("Are you sure you want to reject this scholarship application?", [], "Yes, reject", `<p class="note warn">The student will see: ${esc(r.r.trim())}</p>`)) sAct(x, "rejected", r.r.trim()); }
  if (k === "newann" || k === "editann") {
    const n = S.ann.find(x => x.id === id) || {}, r = await ask(n.id ? "Edit announcement" : "New announcement", [{ k: "title", label: "Title", v: n.title, req: 1 }, { k: "body", label: "Message", v: n.body, area: 1, req: 1 }], "Review");
    if (!r) return;
    const title = r.title.trim(), body = r.body.trim();
    if (n.id && title === n.title && body === n.body) { toast("No changes to save."); return; }
    const preview = `<dl class="sum"><dt>Title</dt><dd>${esc(title)}</dd><dt>Message</dt><dd>${esc(body)}</dd></dl>`;
    if (!await ask(n.id ? "Are you sure you want to save changes to this announcement?" : "Are you sure you want to publish this announcement?", [], n.id ? "Yes, save" : "Yes, publish",
      `<p class="note">${n.id ? "Students will see the updated text." : "Every student will see it right away, and as a pop-up the next time they open the dashboard."}</p>${preview}`)) return;
    try { n.id ? await updateDoc(doc(db, "announcements", id), { title, body }) : await addDoc(collection(db, "announcements"), { title, body, status: "published", ts: serverTimestamp() }); aud(n.id ? "announcement.updated" : "announcement.created", "announcement", id || "new", title, n.id ? { before: { title: n.title, body: n.body }, after: { title, body } } : { after: { title, body } }); await load(); toast("Announcement saved."); } catch (er) { toast("Failed: " + er.code); }
  }
  if (k === "togann") {
    const n = S.ann.find(x => x.id === id), hide = n.status === "published";
    if (!await ask(hide ? "Are you sure you want to archive this announcement?" : "Are you sure you want to publish this announcement again?", [], hide ? "Yes, archive" : "Yes, publish", `<p class="note">${hide ? "Students will no longer see it." : "Students will see it again."}</p><dl class="sum"><dt>Title</dt><dd>${esc(n.title)}</dd></dl>`)) return;
    try { await updateDoc(doc(db, "announcements", id), { status: n.status === "published" ? "archived" : "published" }); aud("announcement." + (n.status === "published" ? "archived" : "published"), "announcement", id, n.title); await load(); toast("Updated."); } catch (er) { toast("Failed: " + er.code); } }
});

document.addEventListener("submit", async e => {
  if (e.target.id !== "sf") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), out = {};
  for (const k of ["benefits", "courses", "quals", "docs"]) if (f[k].trim()) out[k] = f[k].split("\n").map(s => s.trim()).filter(Boolean);
  if (f.instructions.trim()) out.instructions = f.instructions.trim();
  if (f.deadlines.trim()) out.deadlines = f.deadlines.trim();
  if (!await ask("Are you sure you want to publish these changes?", [], "Yes, publish", `<p class="note">This changes what every student sees on the Scholarship page.</p>`)) return;
  try { const before = S.set || {}; await setDoc(doc(db, "settings", "scholarship"), out); aud("settings.updated", "settings", "scholarship", "Program information updated", { before, after: out }); await load(); toast("Scholarship information saved."); } catch (er) { toast("Failed: " + er.code); }
});