// 화면 그리기와 편집 모드
(() => {
  const C = window.CONTENT;
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const isLocal = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  // 저장 방식: 내 맥에서 열면 폴더에, 공개 사이트(주소 끝에 ?edit)에서는 GitHub에 저장해요.
  const mode = isLocal && params.get("mode") !== "github" ? "local" : "github";
  // 편집 버튼은 내 맥에서 열었거나 주소 끝에 ?edit 을 붙였을 때만 보여요.
  const canEdit = isLocal || params.has("edit");
  const plainOK = (() => {
    const d = document.createElement("div");
    d.contentEditable = "plaintext-only";
    return d.contentEditable === "plaintext-only";
  })();

  let editing = false;
  let connected = false;
  let dirty = false;
  let busy = false;
  const previews = {}; // 방금 넣은 사진을 바로 보여 주기 위한 미리보기

  // ── 화면 그리기 ──
  function render() {
    $("#name").textContent = C.site.name;
    $("#tagline").textContent = C.site.tagline;
    $("#footer").textContent = C.site.footer;
    document.title = C.site.name || "Home";
    const main = $("#blocks");
    main.innerHTML = "";
    C.blocks.forEach((b, i) => main.appendChild(blockEl(b, i)));
    applyEditable();
  }

  function editableText(tag, value, ph, onInput) {
    const el = document.createElement(tag);
    el.className = "editable";
    el.dataset.ph = ph;
    el.textContent = value || "";
    el.addEventListener("input", () => { onInput(el.innerText.replace(/\n$/, "")); markDirty(); });
    return el;
  }

  function blockEl(b, i) {
    const el = document.createElement("section");
    el.className = `block ${b.type} ${b.size || ""}`;

    if (b.type === "heading") el.append(editableText("h2", b.text, "제목을 입력하세요", (v) => (b.text = v)));
    if (b.type === "text") el.append(editableText("p", b.text, "글을 입력하세요", (v) => (b.text = v)));
    if (b.type === "image") {
      const fig = document.createElement("figure");
      const img = new Image();
      img.src = previews[b.src] || b.src;
      img.alt = b.caption || "";
      img.loading = "lazy";
      // 공개 사이트에 아직 반영되지 않은 새 사진은 GitHub 원본에서 불러와요
      if (gh) img.onerror = () => { img.onerror = null; img.src = `https://raw.githubusercontent.com/${gh.repo}/${gh.branch}/${b.src}`; };
      fig.append(img, editableText("figcaption", b.caption, "사진 설명 (선택)", (v) => { b.caption = v; img.alt = v; }));
      el.append(fig);
    }

    const tools = document.createElement("div");
    tools.className = "tools";
    const btn = (label, fn) => { const x = document.createElement("button"); x.type = "button"; x.textContent = label; x.onclick = fn; tools.append(x); };
    btn("↑", () => move(i, -1));
    btn("↓", () => move(i, 1));
    if (b.type === "image") btn(b.size === "half" ? "크게" : "반으로", () => { b.size = b.size === "half" ? "" : "half"; markDirty(); render(); });
    btn("삭제", () => { if (confirm("이 블록을 삭제할까요?")) { C.blocks.splice(i, 1); markDirty(); render(); } });
    el.append(tools);
    return el;
  }

  function move(i, d) {
    const j = i + d;
    if (j < 0 || j >= C.blocks.length) return;
    [C.blocks[i], C.blocks[j]] = [C.blocks[j], C.blocks[i]];
    markDirty();
    render();
  }

  function applyEditable() {
    document.querySelectorAll(".editable").forEach((e) => {
      if (editing) e.setAttribute("contenteditable", plainOK ? "plaintext-only" : "true");
      else e.removeAttribute("contenteditable");
    });
  }

  // ── 편집 도구 막대 ──
  const bar = document.createElement("div");
  bar.className = "bar";
  const status = document.createElement("span");
  status.className = "status";

  function drawBar() {
    bar.innerHTML = "";
    bar.classList.toggle("mini", !editing);
    const b = (label, fn, primary) => { const x = document.createElement("button"); x.type = "button"; x.textContent = label; x.onclick = fn; if (primary) x.className = "primary"; bar.append(x); };
    if (!editing) { b("편집", () => setEditing(true), true); return; }
    b("+ 제목", () => addBlock({ type: "heading", text: "" }));
    b("+ 글", () => addBlock({ type: "text", text: "" }));
    if (connected) b("+ 사진", pickPhotos);
    bar.append(status);
    if (connected) b("저장", save, true);
    else b(mode === "local" ? "폴더 연결" : "GitHub 연결", mode === "local" ? connectFolder : connectGitHub, true);
    if (connected && mode === "github") b("연결 해제", disconnectGitHub);
    b("완료", () => setEditing(false));
  }

  function setEditing(on) {
    if (!on && dirty && !confirm("저장하지 않은 변경이 있어요. 그래도 편집을 끝낼까요?")) return;
    editing = on;
    document.body.classList.toggle("editing", on);
    applyEditable();
    drawBar();
    setStatus(on ? "글을 눌러 바로 고치세요" : "");
  }

  function setStatus(t) { status.textContent = t; }
  function markDirty() { dirty = true; setStatus("저장 안 됨"); }

  function addBlock(block) {
    C.blocks.push(block);
    markDirty();
    render();
    const last = $("#blocks").lastElementChild;
    last.scrollIntoView({ behavior: "smooth", block: "center" });
    last.querySelector(".editable")?.focus();
  }

  function ensureConnected() {
    if (connected) return true;
    setStatus(mode === "local" ? "먼저 [폴더 연결]을 눌러 주세요" : "먼저 [GitHub 연결]을 눌러 주세요");
    return false;
  }

  // ════════════════════════════════════════════
  // 저장 방식 1: 내 맥 폴더 (Chrome)
  // 연결한 폴더는 브라우저에 기억해 두고, 다음에는 [폴더 연결]에서 허용만 누르면 돼요.
  // ════════════════════════════════════════════
  let dir = null;
  const idb = (txMode, fn) =>
    new Promise((res, rej) => {
      const r = indexedDB.open("my-site", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => {
        const tx = r.result.transaction("kv", txMode);
        const q = fn(tx.objectStore("kv"));
        tx.oncomplete = () => res(q && q.result);
        tx.onerror = () => rej(tx.error);
      };
      r.onerror = () => rej(r.error);
    });

  async function restoreFolder() {
    try {
      const h = await idb("readonly", (s) => s.get("dir"));
      if (!h) return;
      dir = h;
      connected = (await h.queryPermission({ mode: "readwrite" })) === "granted";
    } catch (_) {}
  }

  async function connectFolder() {
    if (!window.showDirectoryPicker) {
      alert("폴더에 사진을 넣고 저장하는 건 Chrome 브라우저에서 할 수 있어요.\nindex.html을 Chrome으로 열어 주세요.");
      return;
    }
    try {
      if (dir && (await dir.requestPermission({ mode: "readwrite" })) === "granted") {
        connected = true;
      } else {
        const d = await window.showDirectoryPicker({ id: "my-site", mode: "readwrite" });
        await d.getFileHandle("content.js"); // 올바른 폴더인지 확인
        dir = d;
        connected = true;
        idb("readwrite", (s) => s.put(d, "dir")).catch(() => {});
      }
      setStatus("폴더 연결됨");
    } catch (e) {
      if (!connected) dir = null;
      if (e.name === "NotFoundError" || e.name === "TypeMismatchError")
        alert("이 폴더에는 content.js가 없어요. index.html이 들어 있는 폴더를 선택해 주세요.");
    }
    drawBar();
  }

  async function folderWrite(path, data) {
    const parts = path.split("/");
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const fh = await d.getFileHandle(parts.at(-1), { create: true });
    const w = await fh.createWritable();
    await w.write(data);
    await w.close();
  }

  // ════════════════════════════════════════════
  // 저장 방식 2: GitHub (공개 사이트에서, 아이폰 포함)
  // 토큰은 이 기기의 브라우저에만 저장되고, 다른 곳으로 보내지 않아요.
  // ════════════════════════════════════════════
  const GH_KEY = "my-site-github";
  let gh = null; // { token, repo: "아이디/저장소", branch }

  function guessRepo() {
    const h = location.hostname;
    if (!h.endsWith(".github.io")) return "";
    const owner = h.split(".")[0];
    const seg = location.pathname.split("/").filter(Boolean)[0];
    return `${owner}/${seg && !seg.includes(".") ? seg : h}`;
  }

  async function ghFetch(path, opts = {}, info = gh) {
    const r = await fetch(`https://api.github.com/repos/${info.repo}${path}`, {
      ...opts,
      headers: {
        Authorization: `Bearer ${info.token}`,
        Accept: opts.accept || "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!r.ok && !(opts.allow404 && r.status === 404)) {
      const err = new Error(`GitHub ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return r;
  }

  async function ghLogin(info) {
    const repo = await (await ghFetch("", {}, info)).json();
    if (!repo.permissions || !repo.permissions.push) throw new Error("no-push");
    gh = { ...info, branch: repo.default_branch };
    connected = true;
    await loadLatest();
  }

  async function restoreGitHub() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(GH_KEY)); } catch (_) {}
    if (!saved) return;
    try { await ghLogin(saved); } catch (_) { gh = null; connected = false; }
  }

  async function connectGitHub() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(GH_KEY)); } catch (_) {}
    const repo = (prompt("GitHub 저장소를 입력하세요 (아이디/저장소이름)", (saved && saved.repo) || guessRepo()) || "").trim();
    if (!repo) return;
    const token = (prompt("GitHub 토큰을 붙여넣으세요.\n(만드는 방법은 README의 '토큰 만들기' 참고. 이 기기에만 저장돼요.)") || "").trim();
    if (!token) return;
    setStatus("연결 중…");
    try {
      await ghLogin({ token, repo });
      try { localStorage.setItem(GH_KEY, JSON.stringify({ token, repo })); } catch (_) {}
      setStatus("GitHub 연결됨");
    } catch (e) {
      gh = null;
      connected = false;
      setStatus("");
      alert(e.message === "no-push"
        ? "이 토큰으로는 저장소에 쓸 수 없어요. 토큰 권한에서 Contents를 'Read and write'로 해 주세요."
        : "연결하지 못했어요. 저장소 이름과 토큰을 확인해 주세요.");
    }
    drawBar();
  }

  function disconnectGitHub() {
    if (!confirm("이 기기에서 GitHub 연결을 해제할까요? 저장된 토큰이 지워져요.")) return;
    try { localStorage.removeItem(GH_KEY); } catch (_) {}
    gh = null;
    connected = false;
    setStatus("연결 해제됨");
    drawBar();
  }

  // 공개 사이트는 몇 분 늦게 바뀌므로, 편집할 때는 GitHub에서 최신 내용을 가져와요
  async function loadLatest() {
    const r = await ghFetch(`/contents/content.js?ref=${encodeURIComponent(gh.branch)}`, { accept: "application/vnd.github.raw+json" });
    const t = await r.text();
    const fresh = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
    C.site = fresh.site;
    C.blocks = fresh.blocks;
    dirty = false;
    render();
  }

  const toB64 = (u8) => {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };

  async function ghWrite(path, data, message) {
    const u8 = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
    const cur = await ghFetch(`/contents/${encodeURI(path)}?ref=${encodeURIComponent(gh.branch)}`, { allow404: true });
    const sha = cur.status === 404 ? undefined : (await cur.json()).sha;
    await ghFetch(`/contents/${encodeURI(path)}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: toB64(u8), branch: gh.branch, ...(sha ? { sha } : {}) }),
    });
  }

  // ════════════════════════════════════════════
  // 사진 추가와 저장 (두 방식 공통)
  // ════════════════════════════════════════════
  const MAX_SIDE = 2400;

  // 너무 큰 사진은 긴 쪽 2400px로 줄여요 (사이트가 빨리 열리도록)
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 1.5e6) return file;
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * scale);
      cv.height = Math.round(bmp.height * scale);
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.88));
      return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch (_) {
      return file;
    }
  }

  function pickPhotos() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.onchange = () => addPhotos([...input.files]);
    input.click();
  }

  async function addPhotos(files) {
    files = files.filter((f) => f.type.startsWith("image/"));
    if (!files.length || !ensureConnected() || busy) return;
    busy = true;
    try {
      for (const [n, original] of files.entries()) {
        setStatus(`사진 올리는 중… (${n + 1}/${files.length})`);
        const f = await shrink(original);
        const safe = f.name.normalize("NFC").replace(/[^\w.\-가-힣]+/g, "-");
        const path = `images/${Date.now()}-${safe}`;
        if (mode === "local") await folderWrite(path, f);
        else await ghWrite(path, f, `사진 추가: ${safe}`);
        previews[path] = URL.createObjectURL(f);
        C.blocks.push({ type: "image", src: path, caption: "", size: "" });
      }
    } catch (e) {
      alert("사진을 올리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    }
    busy = false;
    render();
    await save(); // 사진은 바로 저장해서 내용과 파일이 어긋나지 않게 해요
    $("#blocks").lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function save() {
    if (!ensureConnected() || busy) return;
    busy = true;
    setStatus("저장 중…");
    const text = "// 사이트 내용. 편집 모드에서 [저장]을 누르면 이 파일이 자동으로 바뀌어요.\nwindow.CONTENT = " + JSON.stringify(C, null, 2) + ";\n";
    try {
      if (mode === "local") await folderWrite("content.js", text);
      else await ghWrite("content.js", text, "사이트 내용 수정");
      dirty = false;
      setStatus(mode === "local" ? "저장됨 ✓" : "저장됨 ✓ 1~2분 뒤 사이트에 반영돼요");
    } catch (e) {
      setStatus("저장 실패");
      alert(e.status === 409
        ? "다른 곳에서 먼저 수정됐어요. 지금 내용을 복사해 두고, 새로고침한 뒤 다시 해 주세요."
        : "저장하지 못했어요. 인터넷 연결이나 연결 상태를 확인해 주세요.");
    }
    busy = false;
  }

  // ── 이벤트 연결 ──
  [["#name", "name"], ["#tagline", "tagline"], ["#footer", "footer"]].forEach(([sel, key]) => {
    $(sel).addEventListener("input", (e) => { C.site[key] = e.target.innerText.replace(/\n$/, ""); markDirty(); });
  });

  const hint = document.createElement("div");
  hint.className = "drop-hint";
  hint.textContent = "여기에 놓으면 사진이 추가돼요";
  document.addEventListener("dragover", (e) => { if (!editing) return; e.preventDefault(); document.body.classList.add("dragging"); });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dragging"); });
  document.addEventListener("drop", (e) => {
    if (!editing) return;
    e.preventDefault();
    document.body.classList.remove("dragging");
    addPhotos([...e.dataTransfer.files]);
  });

  document.addEventListener("keydown", (e) => {
    if (editing && (e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); save(); }
  });
  window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

  // ── 시작 ──
  render();
  if (canEdit) {
    document.body.append(bar, hint);
    (mode === "local" ? restoreFolder() : restoreGitHub()).then(() => {
      drawBar();
      // 아무것도 없는 새 사이트나 ?edit 주소는 편집 모드로 시작해요
      const empty = !C.site.name && C.blocks.every((b) => !b.text && !b.src);
      if (empty || params.has("edit")) setEditing(true);
    });
  }

  // 테스트용
  window.__site = { addPhotos, save, _folder: (d) => { dir = d; connected = true; drawBar(); } };
})();
