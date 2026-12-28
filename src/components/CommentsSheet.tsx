import { completeTag, firstName, splitTags, suggestTags, taggedIds } from '../data/mentions';
import { isAppLink, openInApp, splitLinks } from '../data/links';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addComment, deleteComment, editComment, shrinkPhoto, type Comment, type TargetType } from '../data/comments';
import { useFamily } from './FamilyContext';
import { Icon } from './Icon';
import { AtSign, Bell, CircleHelp, Link2, MessageCircle, Pencil, Trash2 } from 'lucide-react';
import { InlineIcon, leadIcon } from './ChatIcons';
import type { ReactNode } from 'react';

export const byTime = (a: Comment, b: Comment) => (a.createdAt?.toMillis() ?? Infinity) - (b.createdAt?.toMillis() ?? Infinity);

export function CommentsSheet({
  type,
  targetId,
  title,
  comments,
  onClose,
}: {
  type: TargetType;
  targetId: string;
  title: string;
  comments: Comment[];
  onClose: () => void;
}) {
  const [viewing, setViewing] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const list = comments.filter((c) => c.targetType === type && c.targetId === targetId).sort(byTime);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [list.length]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tall" role="dialog" aria-label={`תגובות על ${title}`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2><InlineIcon icon={MessageCircle} size={20} /> {title}</h2>
          <button className="icon-button" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="comments">
          {list.length === 0 && (
            <p className="muted">
              {type === 'item' ? 'אין עדיין הערות. אפשר לכתוב הערה, לצרף תמונה, או לשאול מישהו בוואטסאפ.' : 'אין עדיין תגובות. מה דעתך?'}
            </p>
          )}
          {list.map((c) => (
            <CommentBubble key={c.id} c={c} onPhoto={setViewing} />
          ))}
          <div ref={endRef} />
        </div>
        <Composer
          type={type}
          targetId={targetId}
          placeholder={type === 'item' ? 'הערה על המוצר…' : 'כתיבת תגובה…'}
          label="כתיבת תגובה"
          askAbout={type === 'item' ? title : undefined}
        />
      </div>
      {viewing && <PhotoViewer src={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

export function CommentBubble({ c, onPhoto }: { c: Comment; onPhoto: (src: string) => void }) {
  const { familyId, me, members } = useFamily();
  const [draft, setDraft] = useState<string | null>(null);
  const mine = c.authorUid === me.id;
  const [menu, setMenu] = useState(false);
  // Near the bottom of the screen the menu opens upwards so the typing box never hides it.
  const [up, setUp] = useState(false);
  const openMenu = () => {
    setUp((menuRef.current?.getBoundingClientRect().top ?? 0) > window.innerHeight * 0.55);
    setMenu(true);
  };
  const press = useRef<number | undefined>(undefined);
  const menuRef = useRef<HTMLDivElement>(null);
  const canDelete = mine || me.role === 'admin';
  const lead = c.text ? leadIcon(c.text) : null;

  // A tap anywhere else, or Escape, closes the menu.
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  // Holding a message opens the same menu, as in WhatsApp.
  const holdStart = (e: React.PointerEvent) => {
    if (draft !== null || e.pointerType === 'mouse') return;
    press.current = window.setTimeout(() => {
      openMenu();
      navigator.vibrate?.(10);
    }, 500);
  };
  const holdEnd = () => window.clearTimeout(press.current);

  const save = () => {
    if (draft === null) return;
    const t = draft.trim();
    if (t !== c.text && (t || c.image)) editComment(familyId, c.id, t);
    setDraft(null);
  };
  return (
    <div
      className={`comment ${mine ? 'mine' : ''}`}
      onPointerDown={holdStart}
      onPointerUp={holdEnd}
      onPointerCancel={holdEnd}
      onPointerMove={(e) => (Math.abs(e.movementX) + Math.abs(e.movementY) > 6 ? holdEnd() : undefined)}
      onContextMenu={(e) => {
        if (draft !== null) return;
        e.preventDefault();
        openMenu();
      }}
    >
      <div className="comment-meta">
        <strong>{c.authorName}</strong>
        <span className="muted">
          {c.pending ? 'ממתין לשליחה' : c.createdAt?.toDate().toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}
          {c.editedAt !== undefined && ' · נערך'}
        </span>
        {draft === null && (
          <div className="msg-menu" ref={menuRef}>
            <button type="button" className="link muted msg-more" aria-label="אפשרויות להודעה" aria-haspopup="menu" aria-expanded={menu} onClick={() => (menu ? setMenu(false) : openMenu())}>
              ⋯
            </button>
            {menu && (
              <div className={up ? 'msg-menu-list up' : 'msg-menu-list'} role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenu(false); shareMessage(c); }}>
                  <Icon name="whatsapp" size={18} /> שיתוף
                </button>
                {mine && (
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setDraft(c.text); }}>
                    <Pencil size={18} aria-hidden="true" /> עריכה
                  </button>
                )}
                {canDelete && (
                  <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); if (window.confirm('למחוק את ההודעה?')) deleteComment(familyId, c.id); }}>
                    <Trash2 size={18} aria-hidden="true" /> מחיקה
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {c.image && (
        <button type="button" className="comment-photo" aria-label="הגדלת התמונה" onClick={() => onPhoto(c.image!)}>
          <img src={c.image} alt="תמונה שצורפה" />
        </button>
      )}
      {draft !== null ? (
        <div className="comment-edit">
          <textarea
            aria-label="עריכת ההודעה"
            value={draft}
            maxLength={1000}
            rows={Math.min(6, Math.max(2, draft.split('\n').length))}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="comment-edit-actions">
            <button className="primary" disabled={!draft.trim() && !c.image} onClick={save}>
              שמירה
            </button>
            <button onClick={() => setDraft(null)}>ביטול</button>
          </div>
        </div>
      ) : (
        c.text && (
          <p>
            {lead && <InlineIcon icon={lead.Icon} />}
            {splitTags(lead ? lead.rest : c.text, members.map(firstName)).map((part, i) =>
              part.tag ? <strong key={i} className="tag">{part.text}</strong> : <LinkedText key={i} text={part.text} />,
            )}
          </p>
        )
      )}
      {c.notify && c.notify.length > 0 && (
        <span className="notified"><InlineIcon icon={Bell} size={14} /> {c.notify.map((u) => members.find((m) => m.id === u)?.displayName.split(' ')[0]).filter(Boolean).join(', ')}</span>
      )}
    </div>
  );
}

/** Text with its web addresses tappable; a link to the app itself opens inside it. */
function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((r, i) =>
        !r.href ? (
          r.text
        ) : isAppLink(r.href, location.origin) ? (
          // The long address says nothing to people: a short label instead.
          <a key={i} className="msg-link app-link" href={r.href} onClick={(e) => { e.preventDefault(); openInApp(r.href!); }}>
            <InlineIcon icon={Link2} size={15} />
            פתיחה באפליקציה
          </a>
        ) : (
          <a key={i} className="msg-link" dir="ltr" href={r.href} target="_blank" rel="noopener noreferrer">
            {r.text}
          </a>
        ),
      )}
    </>
  );
}

/**
 * Passes a message on: the phone's share sheet (WhatsApp, with its photo) on
 * touch devices, WhatsApp with the text ready on a computer.
 */
function shareMessage(c: Comment) {
  // Only the words: WhatsApp already shows who is sending them.
  return shareText(c.text, c.image, 'תמונה מהצ׳אט המשפחתי');
}

/** Phone share sheet (with the photo) on touch devices, WhatsApp on a computer. */
async function shareText(text: string, image?: string, fallback = '📷 תמונה') {
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && navigator.share) {
    try {
      if (image) {
        const blob = await (await fetch(image)).blob();
        const file = new File([blob], 'photo.jpg', { type: 'image/jpeg' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], ...(text ? { text } : {}) });
          return;
        }
      }
      await navigator.share({ text: text || fallback });
    } catch {
      /* the person closed the share sheet */
    }
    return;
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text || fallback)}`, '_blank', 'noopener');
}

export function PhotoViewer({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div className="photo-viewer" role="dialog" aria-label="תמונה" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <img src={src} alt="תמונה מוגדלת" />
    </div>
  );
}

/** Text box with photo and "notify" chips, shared by comments and the family chat. */
export function Composer({
  type,
  targetId,
  placeholder,
  label,
  notifyLabel = 'לתייג את',
  notifyFirst = false,
  onCommand,
  hints,
  expand,
  badges,
  commandFor,
  askAbout,
  tagging = false,
}: {
  type: TargetType;
  targetId: string;
  placeholder: string;
  label: string;
  notifyLabel?: string;
  /** Show the tag chips above the text box (the chat) instead of below it. */
  notifyFirst?: boolean;
  /** Handles a command instead of sending it: 'done' clears the box, 'keep' leaves it to fix, null sends it as written. */
  onCommand?: (text: string) => 'done' | 'keep' | null;
  /** Shortcuts offered above the box for what is being typed. */
  hints?: (text: string) => { label: ReactNode; insert: string }[];
  /** Rewrites the text when it is sent ("@ש" grown into "@שגב"). */
  expand?: (text: string) => string;
  /** Labels shown in the box for what was recognised ("📝 פתק", "@שגב"); the text itself is left as typed. */
  badges?: (text: string) => string[];
  /** A command the text starts with, taken out of the text and kept as a label ("📝 פתק"). */
  commandFor?: (text: string) => { word: string; typed: string; label: string; rest: string } | null;
  /** A product's name: offers to ask about it on WhatsApp ("which washing-up liquid?"). */
  askAbout?: string;
  /** Tag people by typing "@name" (the chat) instead of picking them on chips. */
  tagging?: boolean;
}) {
  const { familyId, me, members } = useFamily();
  const [notify, setNotify] = useState<string[]>([]);
  const others = members.filter((m) => m.id !== me.id);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  /** The WhatsApp question window: its own text and photo, separate from the note. */
  const [asking, setAsking] = useState(false);
  const [askText, setAskText] = useState('');
  const [askPhoto, setAskPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const askFileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  /** The command taken out of the text: only its label shows, and it is put back when sending. */
  const [cmd, setCmd] = useState<{ word: string; typed: string; label: string } | null>(null);
  const shown = [...(cmd ? [cmd.label] : []), ...(badges?.(text) ?? [])];
  const shownKey = shown.join(' ');
  // The first line starts after the labels, so they never cover the text.
  const [badgeWidth, setBadgeWidth] = useState(0);
  useLayoutEffect(() => setBadgeWidth(shownKey ? (badgeRef.current?.offsetWidth ?? 0) : 0), [shownKey]);

  /**
   * Sets the text, taking a leading command out of it ("@פ" → the "📝 פתק" label and an
   * empty box). Going on to type more of the command's word, then a space or colon ("תק: "), is dropped too.
   */
  const put = (v: string) => {
    const c = !cmd && commandFor?.(v);
    if (c) {
      setCmd({ word: c.word, typed: c.typed, label: c.label });
      setText(c.rest);
      return;
    }
    const more = v.match(/^([^\s:]*)[\s:]+$/)?.[1];
    setText(cmd && more !== undefined && cmd.word.slice(cmd.typed.length).startsWith(more) ? '' : v);
  };

  const send = () => {
    if (!text.trim() && !photo) return;
    const typed = cmd ? `@${cmd.word}: ${text}` : text;
    const full = expand ? expand(typed) : typed;
    const handled = !photo && onCommand?.(full);
    if (handled === 'keep') return;
    if (handled === 'done') {
      setText('');
      setCmd(null);
      return;
    }
    addComment(familyId, type, targetId, full, photo ?? undefined, tagging ? taggedIds(full, members, me.id) : notify);
    setText('');
    setCmd(null);
    setPhoto(null);
  };

  const openAsk = () => {
    setAskText(text.trim());
    setAsking(true);
  };

  /** Sends the question on WhatsApp (with its photo) and keeps it in the item's notes. */
  const ask = () => {
    const q = askText.trim();
    const message = `שאלה על "${askAbout}" מרשימת הקניות:${q ? `\n${q}` : ''}`;
    shareText(message, askPhoto ?? undefined);
    addComment(familyId, type, targetId, `❓ ${q || 'נשלחה שאלה בוואטסאפ'}`, askPhoto ?? undefined, notify);
    if (q && text.trim() === q) setText('');
    setAskText('');
    setAskPhoto(null);
    setAsking(false);
  };

  const pick = async (file: File | undefined, set: (p: string) => void, input: HTMLInputElement | null) => {
    if (!file) return;
    setPhotoError('');
    setBusy(true);
    try {
      set(await shrinkPhoto(file));
    } catch {
      setPhotoError('לא הצלחנו לטעון את התמונה. נסו תמונה אחרת');
    } finally {
      setBusy(false);
      if (input) input.value = '';
    }
  };

  const allHints = [
    ...(hints?.(text) ?? []),
    ...(tagging ? suggestTags(text, members, me.id).map((n) => ({ label: `@${n}`, insert: completeTag(text, n) })) : []),
  ];

  const tagRow = !tagging && others.length > 0 && (
        <div className="notify-row">
          <span className="assign-label"><InlineIcon icon={notifyFirst ? Bell : AtSign} size={15} /> {notifyLabel}:</span>
          <div className="chips" role="group" aria-label={notifyLabel}>
            {others.map((m) => {
              const on = notify.includes(m.id);
              return (
                <button
                  type="button"
                  key={m.id}
                  className={on ? 'chip on' : 'chip'}
                  aria-pressed={on}
                  onClick={() => setNotify(on ? notify.filter((x) => x !== m.id) : [...notify, m.id])}
                >
                  {m.displayName.split(' ')[0]}
                </button>
              );
            })}
          </div>
        </div>
  );

  return (
    <>
      {photo && (
        <div className="photo-preview">
          <img src={photo} alt="התמונה שתישלח" />
          <button type="button" className="small" onClick={() => setPhoto(null)}>
            הסרת התמונה
          </button>
        </div>
      )}
      {photoError && <p className="error">{photoError}</p>}
      {allHints.length > 0 && (
        <div className="command-hints" role="group" aria-label="פקודות מהירות">
          {allHints.map((h) => (
            <button type="button" key={h.insert} className="chip" onClick={() => {
                put(h.insert);
                boxRef.current?.focus();
              }}>
              {h.label}
            </button>
          ))}
        </div>
      )}
      {notifyFirst && tagRow}
      <form
        className="add-box comment-box"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label="בחירת תמונה"
          onChange={(e) => pick(e.target.files?.[0], setPhoto, fileRef.current)}
        />
        <button
          type="button"
          className="photo-button"
          aria-label="צירוף תמונה"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="camera" size={22} />
        </button>
        <div className="composer-field">
          {shown.length > 0 && (
            <span ref={badgeRef} className="composer-badges" aria-live="polite">
              {shown.map((b) => (
                <span key={b} className="composer-badge">
                  {b}
                </span>
              ))}
            </span>
          )}
          <textarea
            ref={boxRef}
            rows={1}
            value={text}
            maxLength={1000}
            placeholder={placeholder}
            aria-label={label}
            style={badgeWidth ? { textIndent: badgeWidth + 8 } : undefined}
            onChange={(e) => put(e.target.value)}
            onKeyDown={(e) => {
              // Deleting in an empty box takes the command's label off.
              if (e.key === 'Backspace' && cmd && !text) {
                e.preventDefault();
                setCmd(null);
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
        </div>
        <button className="primary add-button" aria-label="שליחה" disabled={busy || (!text.trim() && !photo)}>
          ↑
        </button>
      </form>
      {!notifyFirst && tagRow}
      {askAbout && (
        <button type="button" className="ask-whatsapp" onClick={openAsk}>
          <Icon name="whatsapp" size={20} /> שאלה על המוצר בוואטסאפ
        </button>
      )}
      {asking && (
        <div className="sheet-backdrop ask-backdrop" onClick={() => setAsking(false)}>
          <div className="sheet ask-sheet" role="dialog" aria-label="שאלה בוואטסאפ" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2><InlineIcon icon={CircleHelp} size={20} /> שאלה על {askAbout}</h2>
              <button type="button" className="icon-button" aria-label="סגירת השאלה" onClick={() => setAsking(false)}>
                ✕
              </button>
            </div>
            <textarea
              className="ask-text"
              rows={3}
              value={askText}
              maxLength={1000}
              autoFocus
              placeholder="למשל: איזה סוג לקנות?"
              aria-label="השאלה"
              onChange={(e) => setAskText(e.target.value)}
            />
            <input
              ref={askFileRef}
              type="file"
              accept="image/*"
              hidden
              aria-label="בחירת תמונה לשאלה"
              onChange={(e) => pick(e.target.files?.[0], setAskPhoto, askFileRef.current)}
            />
            {askPhoto ? (
              <div className="photo-preview">
                <img src={askPhoto} alt="התמונה שתצורף לשאלה" />
                <button type="button" className="small" onClick={() => askFileRef.current?.click()}>
                  החלפה
                </button>
                <button type="button" className="small" onClick={() => setAskPhoto(null)}>
                  הסרה
                </button>
              </div>
            ) : (
              <button type="button" className="ask-photo" disabled={busy} onClick={() => askFileRef.current?.click()}>
                <Icon name="camera" size={18} /> {busy ? 'טוען תמונה…' : 'הוספת תמונה'}
              </button>
            )}
            {photoError && <p className="error">{photoError}</p>}
            <button type="button" className="primary ask-send" disabled={busy} onClick={ask}>
              <Icon name="whatsapp" size={20} /> שליחה בוואטסאפ
            </button>
          </div>
        </div>
      )}
    </>
  );
}
