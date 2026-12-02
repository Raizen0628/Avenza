/* AVENZA – shared page chrome: bell and log-out icons, and the account dropdown
   (Profile, About, Log out) on the name chip in the top bar. */
import { icon } from "./icons.js";
import { auth } from "./firebase-config.js";
import { signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const bell = document.getElementById("bellIcon");
if (bell) bell.innerHTML = icon("bell", 20);
const out = document.getElementById("logout");
if (out) out.innerHTML = icon("logout") + "<span>Log out</span>";

/* ---------- About box (edit the wording here) ---------- */
function about() {
  const d = document.createElement("dialog");
  d.innerHTML = `<div class="dlg"><h3>About Avenza</h3>
    <p class="lead">Your Future, Our Support</p>
    <p>Avenza is the scholarship portal for the SM Foundation College Scholarship. Students enroll, apply for the exam, track their progress and apply for a scholarship in one place. Admins review enrollments and applications, publish results and manage scholarships.</p>
    <dl class="sum"><dt>Version</dt><dd>1.0</dd><dt>Sign-in</dt><dd>Email or Google, with two-step verification</dd><dt>Data</dt><dd>Firebase for accounts and records, Supabase for private documents</dd></dl>
    <div class="acts"><button type="button" class="alt" data-x="close">Close</button></div></div>`;
  document.body.append(d);
  d.addEventListener("click", e => { if (e.target.closest("[data-x]") || e.target === d) d.close(); });
  d.addEventListener("close", () => d.remove());
  d.showModal();
}

/* ---------- Account dropdown ---------- */
const user = document.querySelector(".top .user");
if (user) {
  const admin = document.body.dataset.need === "admin";
  const wrap = document.createElement("div");
  wrap.className = "usermenu";
  user.before(wrap); wrap.append(user);

  user.setAttribute("role", "button");
  user.setAttribute("aria-haspopup", "menu");
  user.setAttribute("aria-expanded", "false");
  user.tabIndex = 0;

  const menu = document.createElement("div");
  menu.className = "menu"; menu.hidden = true; menu.setAttribute("role", "menu");
  menu.innerHTML = (admin ? "" : `<button type="button" role="menuitem" data-m="profile">${icon("profile")}<span>Profile</span></button>`)
    + `<button type="button" role="menuitem" data-m="about">${icon("sch")}<span>About</span></button><hr>`
    + `<button type="button" role="menuitem" class="out" data-m="logout">${icon("logout")}<span>Log out</span></button>`;
  wrap.append(menu);

  const items = () => [...menu.querySelectorAll("button")];
  const close = back => { menu.hidden = true; user.setAttribute("aria-expanded", "false"); if (back) user.focus(); };
  const open = () => { menu.hidden = false; user.setAttribute("aria-expanded", "true"); items()[0].focus(); };

  user.addEventListener("click", () => (menu.hidden ? open() : close(false)));
  user.addEventListener("keydown", e => {
    if (["Enter", " ", "ArrowDown"].includes(e.key)) { e.preventDefault(); if (menu.hidden) open(); }
  });
  document.addEventListener("click", e => { if (!wrap.contains(e.target)) close(false); });
  menu.addEventListener("keydown", e => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === "Tab") close(false);
  });
  menu.addEventListener("click", async e => {
    const b = e.target.closest("[data-m]"); if (!b) return;
    close(false);
    if (b.dataset.m === "profile") document.dispatchEvent(new CustomEvent("avz:go", { detail: "profile" }));
    else if (b.dataset.m === "about") about();
    else if (b.dataset.m === "logout") { try { await signOut(auth); } finally { location.href = "index.html"; } }
  });
}