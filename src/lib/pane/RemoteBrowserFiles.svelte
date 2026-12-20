<script lang="ts">
  // 파일 패널을 열었을 때만 메인 PC의 다운로드 폴더를 읽는다. 페이지에는 경로나 바이트를 주지 않는다.
  import UiIcon from "$lib/UiIcon.svelte";
  import { onMount } from "svelte";
  import { localBackend } from "$lib/fs-backend";
  import { localWriteFile, nextOp } from "$lib/fs-ops";
  import { REMOTE_RAW_MAX_BYTES } from "$lib/ipc";
  import { humanSize } from "$lib/sftp";
  import type { SftpEntry } from "$lib/sftp-browser";
  import { DEVICE_DOWNLOAD_MAX_BYTES, deviceDownloadTooBig, saveBlobToDevice } from "$lib/browser/device-download";
  import { t } from "$lib/i18n/i18n.svelte.js";

  const backend = localBackend();
  let dir = $state("");
  let entries = $state.raw<SftpEntry[]>([]);
  let query = $state("");
  let limit = $state(100);
  let status = $state("");
  let busy = $state(false);
  let op = $state<number | null>(null);
  let picker: HTMLInputElement;
  let closed = false;
  const matches = $derived(entries.filter(row => row.name.toLowerCase().includes(query.toLowerCase())));

  async function refresh(message = "") {
    busy = true;
    limit = 100;
    status = message;
    try {
      dir = (await backend.places()).find(p => p.kind === "downloads")?.path ?? "";
      if (!dir || closed) throw Error();
      entries = (await backend.list(dir))
        .filter(row => row.kind === "file" && !/\.(crdownload|part)$/i.test(row.name))
        .sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    } catch {
      entries = [];
      status = t("pane.mirror.cast.listError");
    } finally {
      busy = false;
    }
  }

  function cancel() {
    if (op !== null) void backend.cancel(op).catch(() => {});
    op = null;
    status = "";
  }

  onMount(() => {
    void refresh();
    return () => { closed = true; cancel(); };
  });

  async function upload(file?: File) {
    picker.value = "";
    if (!file || !dir || busy) return;
    busy = true;
    status = file.name;
    try {
      await localWriteFile(dir, file, "rename", t);
      query = "";
      if (!closed) await refresh(t("pane.mirror.cast.sent"));
    } catch (e) {
      status = e instanceof Error ? e.message : t("pane.mirror.cast.failed");
    } finally {
      busy = false;
    }
  }

  async function download(row: SftpEntry) {
    if (busy || deviceDownloadTooBig(row.size)) return;
    const id = nextOp();
    op = id;
    busy = true;
    let oversized = false;
    status = row.name;
    try {
      const bytes = await backend.readImage(row.path, id, p => {
        if (op !== id || oversized) return;
        status = humanSize(p.bytesDone) + " / " + humanSize(p.bytesTotal);
        if (deviceDownloadTooBig(p.bytesTotal)) {
          oversized = true;
          void backend.cancel(id).catch(() => {});
        }
      });
      if (closed || op !== id) return;
      oversized ||= deviceDownloadTooBig(bytes.byteLength);
      if (oversized) throw Error();
      saveBlobToDevice(new Blob([bytes], {type:"application/octet-stream"}), row.name);
      status = "";
    } catch {
      if (op === id) status = t(oversized ? "pane.mirror.cast.tooBig" : "pane.mirror.cast.failed");
    } finally {
      busy = false;
      op = null;
    }
  }
</script>

<div class="files">
  <div class="heading">
    <strong>{t("pane.mirror.cast.downloads")}</strong>
    <button type="button" disabled={busy} aria-label={t("pane.web.reload")} onclick={() => void refresh()}><UiIcon name="refresh"/></button>
  </div>
  <input hidden type="file" bind:this={picker} onchange={ev => void upload(ev.currentTarget.files?.[0])}/>
  <button class="upload" type="button" disabled={busy || !dir} onclick={() => picker.click()}>
    <UiIcon name="upload"/>{t("pane.mirror.cast.upload")} · {humanSize(REMOTE_RAW_MAX_BYTES)}
  </button>
  <small>{t("pane.mirror.cast.transferLimit")}</small>
  <div role="status">
    {status}
    {#if op !== null}<button type="button" onclick={cancel}>{t("pane.mirror.cast.cancel")}</button>{/if}
  </div>
  <strong>{t("pane.mirror.cast.download")} · {humanSize(DEVICE_DOWNLOAD_MAX_BYTES)}</strong>
  <input type="search" bind:value={query} oninput={() => limit=100} placeholder={t("pane.mirror.cast.search")} aria-label={t("pane.mirror.cast.search")}/>
  {#each matches.slice(0,limit) as row (row.path)}
    {@const tooBig = deviceDownloadTooBig(row.size)}
    <button type="button" class="file" disabled={busy || tooBig} onclick={() => void download(row)}
      title={tooBig ? t("pane.mirror.cast.tooBig") : row.name}>
      <span>{row.name}</span><small>{humanSize(row.size)}</small><UiIcon name="download"/>
    </button>
  {:else}
    {#if !busy && !status}<small>{t("pane.mirror.cast.none")}</small>{/if}
  {/each}
  {#if matches.length>limit}
    <button type="button" onclick={()=>limit+=100}>{t("pane.mirror.cast.moreFiles")} ({limit}/{matches.length})</button>
  {/if}
</div>

<style>
  .files { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; }
  .heading, button { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  input, button { padding:7px; color:inherit; background:transparent; border:1px solid transparent; border-radius:6px; font:inherit; }
  input { border-color:var(--border); }
  button { cursor:pointer; }
  button:hover:enabled { background:color-mix(in srgb,var(--accent) 12%,transparent); }
  button:disabled { opacity:.5; cursor:default; }
  span { flex:1; text-align:left; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  small { opacity:.78; font-size:11px; }
  [role=status] { margin-bottom:8px; color:var(--accent); overflow-wrap:anywhere; }
  .upload { justify-content:center; border-color:var(--border); color:var(--accent); }
</style>
