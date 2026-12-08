export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const tag = s => `<span class="tag ${String(s).replace(/[^A-Za-z0-9_-]+/g, "-")}">${esc(s)}</span>`;
export const when = t => t?.seconds ? new Date(t.seconds * 1000).toLocaleDateString() : "";

let toastTimer;
export function toast(m) {
  const t = document.getElementById("toast");
  t.textContent = m; t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

/* Generic dialog: fields=[] gives a plain confirm. Resolves to values object or null. */
export function ask(title, fields = [], ok = "Confirm", html = "") {
  return new Promise(res => {
    const d = document.createElement("dialog");
    d.innerHTML = `<form method="dialog" class="dlg"><h3>${esc(title)}</h3>${html}${fields.map(f => `<label>${esc(f.label)}${f.area
      ? `<textarea name="${esc(f.k)}" rows="3" ${f.req ? "required" : ""}>${esc(f.v)}</textarea>`
      : `<input name="${esc(f.k)}" type="${f.type || "text"}" value="${esc(f.v)}" ${f.req ? "required" : ""}>`}</label>`).join("")}
      <div class="acts"><button value="x" formnovalidate class="alt">${ok ? "Cancel" : "Close"}</button>${ok ? `<button value="ok">${esc(ok)}</button>` : ""}</div></form>`;
    document.body.append(d);
    d.addEventListener("close", () => {
      const o = d.returnValue === "ok" ? Object.fromEntries(new FormData(d.querySelector("form"))) : null;
      d.remove(); res(o);
    });
    d.showModal();
  });
}

/* One history line shown on an application (was "history", which shadowed window.history) */
export const entry = (by, text) => ({ t: Date.now(), by, text });

/* ---------- Scholarship helpers (used by student + admin) ---------- */
export const cap = s => s ? s[0].toUpperCase() + s.slice(1) : "";

/* ---------- Scholarship coverage by GWA (25 / 50 / 75 / 100 %) ---------- */
export const TIER_NAME = { 25: "Financial assistance", 50: "Half scholarship", 75: "Three-quarter scholarship", 100: "Full scholarship" };
const num = v => (v === "" || v == null || !Number.isFinite(+v)) ? null : +v;

/* GWA needed for each level. Older scholarships that only had a minimum GWA are scaled from it. */
export const tiersOf = s => {
  if (s.tiers) return { t25: +s.tiers.t25, t50: +s.tiers.t50, t75: +s.tiers.t75, t100: +s.tiers.t100 };
  const b = +s.minGwa || 80;
  return { t25: b, t50: Math.min(100, b + 5), t75: Math.min(100, b + 10), t100: Math.min(100, b + 15) };
};
export const coverage = (s, gwa) => {
  const t = tiersOf(s), g = num(gwa);
  return g === null ? 0 : g >= t.t100 ? 100 : g >= t.t75 ? 75 : g >= t.t50 ? 50 : g >= t.t25 ? 25 : 0;
};
export const coverText = p => p ? `${p}% · ${TIER_NAME[p]}` : "Not eligible";
export const tierText = s => { const t = tiersOf(s); return [25, 50, 75, 100].map(p => `${p}% at GWA ${t["t" + p]}+`).join(" · "); };

/* Returns a list of unmet requirements (empty list = meets all). f = { gwa, income }.
   Blank or non-numeric answers count as NOT meeting a requirement. */
export const meets = (s, f) => {
  const miss = [], income = num(f.income);
  if (coverage(s, f.gwa) === 0) miss.push(`GWA below ${tiersOf(s).t25}%`);
  if (s.maxIncome && (income === null || income > +s.maxIncome)) miss.push(`income above ₱${(+s.maxIncome).toLocaleString()}`);
  return miss;
};

export const reqText = s => [
  tierText(s),
  s.maxIncome ? `Household income ₱${(+s.maxIncome).toLocaleString()} or less` : "",
  s.amount ? `Up to ${"₱" + (+s.amount).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} per semester` : ""
].filter(Boolean).join(" · ");

/* Slots left: "filled" is kept up to date by the admin whenever a scholarship application is approved. */
export const slotsLeft = s => s.slots ? Math.max(0, +s.slots - (+s.filled || 0)) : Infinity;
export const isOpen = s => s.status === "open" && (!s.deadline || new Date(s.deadline + "T23:59:59") >= new Date()) && slotsLeft(s) > 0;
/* Philippine peso, always two decimals */
export const peso = n => "₱" + (+n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- Education level, and how long the scholarship can last ---------- */
export const LEVELS = { shs: "Senior High School", incoming: "Incoming college freshman (upcoming)", y1: "College 1st year", y2: "College 2nd year", y3: "College 3rd year", y4: "College 4th year", y5: "College 5th year", y6: "College 6th year" };
/* 0 = still in Senior High School, 1 = incoming or 1st year, 2 = 2nd year, ... */
export const yearNo = l => l === "incoming" ? 1 : /^y[1-6]$/.test(l || "") ? +l[1] : 0;
/* The school year starts around August. Returns the starting year of the current school year. */
export const syStart = (d = new Date()) => d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
/* Starting year of the LAST school year of the course. f = { level, courseYears, levelSY } (levelSY = school year when the level was recorded). */
export const lastBase = f => {
  const y = yearNo(f?.level), len = +f?.courseYears, b = +f?.levelSY;
  if (!y || !len || !b) return 0;
  return f.level === "incoming" ? b + len : b + (len - y);
};
export const endSY = f => { const l = lastBase(f); return l ? `SY ${l}-${l + 1}` : ""; };
export const yearsLeft = f => { const y = yearNo(f?.level), len = +f?.courseYears; return y && len ? Math.max(0, len - y + 1) : 0; };
export const levelText = f => !f?.level ? "" : f.level === "shs" ? LEVELS.shs : `${LEVELS[f.level] || ""}${f.courseYears ? ` · ${f.courseYears}-year course` : ""}`;
export const durText = f => f?.level === "shs" ? "Starts when you enter college" : lastBase(f) ? `${yearsLeft(f)} year${yearsLeft(f) === 1 ? "" : "s"} of college left · until ${endSY(f)}` : "";

/* Current semester for renewals: 1st semester = July to December, 2nd semester = January to June. */
export const curTerm = (d = new Date()) => {
  const sy = syStart(d), sem = d.getMonth() >= 6 ? 1 : 2;
  return { id: `${sy}-${sem}`, label: `${sem === 1 ? "1st" : "2nd"} semester, SY ${sy}-${sy + 1}` };
};

/* The first renewal is NOT due right after becoming a scholar. It opens after the scholar has finished a semester:
   incoming freshmen and SHS students renew after their first college semester, everyone else the term after approval. */
export const termLabel = id => { const [y, s] = String(id).split("-"); return `${+s === 1 ? "1st" : "2nd"} semester, SY ${y}-${+y + 1}`; };
const nextTerm = id => { const [y, s] = id.split("-").map(Number); return s === 1 ? `${y}-2` : `${y + 1}-1`; };
export const firstRenewalTerm = (form, approvedAt) => {
  const b = +form?.levelSY;
  if (b && (form.level === "incoming" || form.level === "shs")) return `${b + 1}-2`;
  return nextTerm(curTerm(approvedAt instanceof Date ? approvedAt : new Date()).id);
};
export const renewalOpen = (form, approvedAt) => curTerm().id >= firstRenewalTerm(form, approvedAt);

/* Scholarship amount: the admin sets the amount per semester at 100% coverage. The student gets that amount times their coverage. */
export const amountText = (s, pct) => s?.amount && pct ? `${peso(+s.amount * pct / 100)} per semester` : "";
export const coverFull = (s, pct) => coverText(pct) + (amountText(s, pct) ? " · " + amountText(s, pct) : "");

/* Where the student finished high school. Students from before K-12 (no Senior High School) and ALS graduates are accepted too. */
export const BACKGROUNDS = { shs: "Senior High School (K-12)", oldhs: "Old curriculum high school (before K-12)", als: "ALS (Alternative Learning System)" };

/* A scholar who fails this many subjects in total loses the scholarship. Any failed subject puts the scholar on probation. */
export const MAX_FAILED_SUBJECTS = 3;