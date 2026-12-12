import { intlLocale, type AppLocale, type UpdateState } from "@vela/shared";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import openTypeIcon from "../../assets/opentype.png";
import { fillTemplate, useUpdates } from "../../hooks/useUpdates";
import { Icon } from "../icons";
import { Markdown } from "../Markdown";
import type { SettingsCopy } from "../settings-copy";
import { aboutAuthor, openTypeProject } from "./about-author";
import { SettingsBlock, SettingsGroup, SettingsSwitch } from "./primitives";
import "../../updates.css";

function ReleaseNotesButton({ notes, copy }: { notes: string; copy: SettingsCopy }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = () => setOpen(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const trigger = triggerRef.current;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  return <>
    <button ref={triggerRef} type="button" className="settings-secondary update-notes-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {copy.updates.viewNotes}
    </button>
    {open && createPortal(
      <dialog ref={dialogRef} className="modal modal-lg update-notes-dialog" aria-labelledby={titleId}
        onCancel={event => { event.preventDefault(); close(); }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
        }}
        onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
        <header className="modal-head is-ruled">
          <h2 id={titleId} className="update-notes-heading">
            <span className="update-notes-icon"><Icon name="document" size={16} /></span>
            {copy.updates.notes}
          </h2>
          <button type="button" className="modal-close" aria-label={copy.close} onClick={close}><Icon name="close" size={18} /></button>
        </header>
        <div className="modal-body" lang="en" translate="no" tabIndex={0}>
          <Markdown text={notes} />
        </div>
        <footer className="modal-foot is-ruled">
          <span className="update-notes-language">{copy.updates.originalEnglish}</span>
          <button type="button" className="modal-btn modal-btn-primary" onClick={close}>{copy.done}</button>
        </footer>
      </dialog>, document.body)}
  </>;
}

function percent(state: UpdateState): number | null {
  const progress = state.progress;
  return progress && progress.totalBytes > 0 ? Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100)) : null;
}

interface UpdatesPageProps {
  copy: SettingsCopy;
  locale: AppLocale;
  onReplayIntro?: () => void;
  onRestartOnboarding?: () => void;
}

export function UpdatesPage(props: UpdatesPageProps) {
  const text = props.copy.updates;
  return <section className="settings-section">
    <SettingsGroup>
      <UpdateControls {...props} />
      <section className="settings-block about-author-row" data-setting-id="about-author">
        <div className="about-author-identity">
          <h3>{text.author}</h3>
          <span className="settings-hint">{aboutAuthor.name}</span>
        </div>
        {aboutAuthor.profiles.map(({ platform, icon, href }) => (
          <a key={platform} className="settings-external-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${platform} · ${aboutAuthor.name}`}>
            <Icon name={icon} size={16} /><span>{platform}</span>
          </a>
        ))}
      </section>
      <SettingsBlock id="about-opentype" title={text.otherProjects}>
        <div className="about-project">
          <img src={openTypeIcon} width={88} height={88} alt="" draggable={false} />
          <div className="about-project-copy">
            <h4>{openTypeProject.name}</h4>
            <p className="settings-hint">{text.openTypeDescription}</p>
            <a className="settings-external-link" href={openTypeProject.href} target="_blank" rel="noopener noreferrer">
              {text.openTypeWebsite}<Icon name="external" size={12} />
            </a>
          </div>
        </div>
      </SettingsBlock>
      <SettingsBlock id="about-exchange-rate" title={text.exchangeRateSource} layout="inline">
        <a className="settings-external-link" href="https://frankfurter.dev/" target="_blank" rel="noopener noreferrer">
          Frankfurter<Icon name="external" size={12} />
        </a>
      </SettingsBlock>
    </SettingsGroup>
  </section>;
}

function UpdateControls({ copy, locale, onReplayIntro, onRestartOnboarding }: UpdatesPageProps) {
  const text = copy.updates;
  const { state, api } = useUpdates();
  const [acting, setActing] = useState(false);
  if (!api) return <p className="settings-note">{text.unavailable}</p>;
  if (!state) return <div aria-busy="true" />;

  const act = async (action: () => Promise<unknown>) => {
    setActing(true);
    try { await action(); } catch { /* 错误状态由主进程推送 */ } finally { setActing(false); }
  };
  const working = acting || state.status === "checking" || state.status === "downloading";
  const progress = percent(state);
  const checkedAt = state.checkedAt ? new Date(state.checkedAt).toLocaleString(intlLocale(locale)) : null;

  let status: string;
  switch (state.status) {
    case "checking": status = text.checking; break;
    case "up-to-date": status = text.upToDate; break;
    case "available": status = fillTemplate(state.installable && !state.autoUpdate ? text.availableManual : state.installable ? text.available : text.notInstallable, state.version ?? ""); break;
    case "downloading": status = fillTemplate(text.downloading, state.version ?? ""); break;
    case "ready": status = fillTemplate(text.ready, state.version ?? ""); break;
    case "error": status = text.errors[state.error?.code ?? "unknown"]; break;
    default: status = text.idle;
  }

  return <>
    <SettingsBlock id="update-status" title={text.title}>
      <div className="update-card" aria-busy={working}>
        <div className="update-card-head">
          <div className="update-card-main">
            <span className="update-version">{fillTemplate(text.versionLine, state.currentVersion)}</span>
            <span className={`update-status${state.status === "error" ? " error" : ""}`} role="status">{status}</span>
            {state.status === "ready" ? <span className="update-sub">{text.readyHint}</span> : null}
            {state.status === "downloading" ? <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? undefined}>
              <span style={{ width: `${progress ?? 4}%` }} />
            </div> : null}
            {checkedAt && (state.status === "up-to-date" || state.status === "available") ? <span className="update-sub">{fillTemplate(text.lastChecked, checkedAt)}</span> : null}
            {state.status === "error" && state.error?.message ? <span className="update-sub update-detail">{state.error.message}</span> : null}
          </div>
          <div className="settings-actions">
            {state.status === "ready"
              ? <button className="primary-btn" type="button" onClick={() => void act(() => api.restart())}>{text.restartNow}</button>
              : state.status === "available" && state.installable && !state.autoUpdate
                ? <button className="primary-btn" type="button" disabled={acting} onClick={() => void act(() => api.download())}>{text.downloadNow}</button>
                : state.status === "available" && !state.installable
                  ? <button className="primary-btn" type="button" onClick={() => void act(() => api.openReleasePage())}>{text.openReleasePage}</button>
                  : null}
            <button className="settings-secondary" type="button" disabled={working || state.status === "ready"} onClick={() => void act(() => api.check())}>
              {state.status === "checking" ? text.checking : text.checkNow}
            </button>
          </div>
        </div>
        {state.notes?.trim() && state.version && (state.status === "available" || state.status === "downloading" || state.status === "ready")
          ? <ReleaseNotesButton key={state.version} notes={state.notes} copy={copy} /> : null}
      </div>
    </SettingsBlock>
    <SettingsBlock id="update-auto" title={text.autoTitle} hint={text.autoHint} layout="inline">
      <SettingsSwitch checked={state.autoUpdate} label={text.autoTitle} onChange={next => void act(() => api.setAutoUpdate(next))} />
    </SettingsBlock>
    {onReplayIntro ? <SettingsBlock id="update-intro" title={text.replayTitle} hint={text.replayHint} layout="inline">
      <button className="settings-secondary" type="button" onClick={onReplayIntro}>{text.replayAction}</button>
    </SettingsBlock> : null}
    {onRestartOnboarding ? <SettingsBlock id="update-onboarding" title={text.onboardingTitle} hint={text.onboardingHint} layout="inline">
      <button className="settings-secondary" type="button" onClick={onRestartOnboarding}>{text.onboardingAction}</button>
    </SettingsBlock> : null}
  </>;
}
