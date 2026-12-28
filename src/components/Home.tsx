import { BrandLogo } from './BrandLogo';
import { useEffect, useMemo, useState } from 'react';
import { useComments, useTargetComments, useItemPhotos, useDoc, useEvents, useItems, useMembers, useOnline, usePendingRequests, useSchedules, useTasks, useLists, useListEntries, useBirthdays, usePrivateNotes, useTrips, useTripDocs, useTripLinks } from '../data/hooks';
import type { Member } from '../data/family';
import { commentKey, type TargetType } from '../data/comments';
import { ShoppingList, type ShopPage } from './ShoppingList';
import { FamilySettings } from './FamilySettings';
import { Dashboard } from './Dashboard';
import { CalendarView } from './CalendarView';
import { CommentsSheet } from './CommentsSheet';
import { ChatView } from './ChatView';
import { ScheduleSheet } from './ScheduleSheet';
import { ListsView } from './ListsView';
import { BirthdaysSheet } from './BirthdaysSheet';
import { TripPrefetch, TripsView } from './TripsView';
import { daysUntil } from '../data/birthdays';
import { readTripLink, splitTrips } from '../data/trips';
import { ErrorBoundary } from './ErrorBoundary';
import { defaultScheduleUid } from '../data/schedules';
import { Icon, type IconName } from './Icon';
import { clearBadge, takePendingUrl } from '../push';
import { FamilyContext } from './FamilyContext';
import { ConfirmHost } from './ConfirmSheet';

interface Family {
  name: string;
  deptOrder: string[];
}

/** 'trips' opens from its home square; it has no place in the bottom bar. */
export type View = 'home' | 'list' | 'calendar' | 'lists' | 'chat' | 'trips';
/** Where a screen can be opened: the bottom-bar screens, plus the calendar's tasks side and the shopping squares ('list' is the list itself). */
export type Screen = View | 'tasks' | 'shop';

/** How many chat messages are read at a time (the rest load on request). */
const CHAT_PAGE = 50;

const VIEWS: { id: Exclude<View, 'trips'>; label: string; icon: IconName }[] = [
  { id: 'home', label: 'בית', icon: 'home' },
  { id: 'list', label: 'קניות', icon: 'cart' },
  { id: 'lists', label: 'פתקים', icon: 'list' },
  { id: 'calendar', label: 'יומן', icon: 'calendar' },
  { id: 'chat', label: 'צ׳אט', icon: 'chat' },
];

export const START_KEY = 'startScreen';
const isScreen = (v: unknown): v is Screen => v === 'tasks' || VIEWS.some((x) => x.id === v);
const viewOf = (s: Screen): View => (s === 'tasks' ? 'calendar' : s === 'shop' ? 'list' : s);

export function readCachedStart(): Screen | null {
  try {
    const v = localStorage.getItem(START_KEY);
    return isScreen(v) ? v : null;
  } catch {
    return null;
  }
}

export function Home({ familyId, me, startScreen }: { familyId: string; me: Member; startScreen?: string | null }) {
  const family = useDoc<Family>(['families', familyId]);
  const items = useItems(familyId);
  const tasks = useTasks(familyId);
  const events = useEvents(familyId);
  const [chatSize, setChatSize] = useState(CHAT_PAGE);
  const comments = useComments(familyId, chatSize);
  const targetComments = useTargetComments(familyId);
  const schedules = useSchedules(familyId);
  const [scheduleFor, setScheduleFor] = useState<string | null>(null);
  const familyLists = useLists(familyId);
  const privateNotes = usePrivateNotes(familyId, me.id);
  // Private notes join the family's lists and notes; each viewer gets only their own.
  const lists = useMemo(
    () => (familyLists ? [...familyLists, ...(privateNotes ?? []).filter((p) => !familyLists.some((l) => l.id === p.id))] : familyLists),
    [familyLists, privateNotes],
  );
  const listEntries = useListEntries(familyId);
  // A trip's suitcase lists live with the trip, not among the family's notes and lists.
  const generalLists = useMemo(() => lists?.filter((l) => !l.tripId), [lists]);
  const packLists = useMemo(() => lists?.filter((l) => !!l.tripId), [lists]);
  const [listId, setListId] = useState<string | null>(null);
  // The lists screen: the library (null), "פתקים כלליים" ('') or a folder.
  const [noteFolder, setNoteFolder] = useState<string | null>(null);
  const birthdays = useBirthdays(familyId);
  const trips = useTrips(familyId);
  const tripDocs = useTripDocs(familyId);
  const tripLinks = useTripLinks(familyId);
  // A trip under way, or starting within a week, is kept on this phone for use without a connection.
  const soonTrips = useMemo(() => splitTrips(trips ?? []).ahead.filter((t) => daysUntil(t.startDate) <= 7), [trips]);
  const [tripId, setTripId] = useState<string | null>(null);
  const [tripCat, setTripCat] = useState<string | null>(null);
  // undefined: closed; null: the whole book; an id: that birthday.
  const [birthdayOpen, setBirthdayOpen] = useState<string | null | undefined>(undefined);
  const [birthdayNew, setBirthdayNew] = useState<{ day: number; month: number } | undefined>(undefined);
  const members = useMembers(familyId);
  const online = useOnline();
  const isAdmin = me.role === 'admin';
  const requests = usePendingRequests(familyId, isAdmin);
  const firstScreen: Screen = readCachedStart() ?? (isScreen(startScreen) ? startScreen : 'home');
  const [view, setView] = useState<View>(viewOf(firstScreen));
  // Shopping opens on its four squares; the home square's "לרשימה", and things that point at an item, open the list itself.
  // A start screen of "רשימת הקניות" opens the list itself, as the setting says.
  const [shopPage, setShopPage] = useState<ShopPage>(firstScreen === 'list' ? 'list' : 'menu');
  // The calendar always opens on the calendar; "tasks" (the home square, a task's notification) opens it with the tasks window on top.
  const [tasksOpen, setTasksOpen] = useState(firstScreen === 'tasks');
  const go = (s: Screen) => {
    setTasksOpen(s === 'tasks');
    if (s === 'trips') (setTripId(null), setTripCat(null));
    if (s === 'list' || s === 'shop') setShopPage(s === 'shop' ? 'menu' : 'list');
    setView(viewOf(s));
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [writeError, setWriteError] = useState('');

  const [thread, setThread] = useState<{ type: TargetType; id: string; title: string } | null>(null);

  // A tapped notification opens the app at /?open=comments&type=…&id=…
  const [deepLink, setDeepLink] = useState<DeepLink | null>(() => readDeepLink(location.href));
  useEffect(() => {
    // Opening the app (not via the notification itself) still lands on the newest notification.
    const openPending = async () => {
      const url = await takePendingUrl();
      clearBadge();
      const link = url && readDeepLink(url);
      if (link) setDeepLink(link);
    };
    openPending();
    const onVisible = () => document.visibilityState === 'visible' && openPending();
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-url') {
        takePendingUrl(); // already handled by the tap
        setDeepLink(readDeepLink(e.data.url));
      }
    };
    // A link to the app tapped inside the app (e.g. in the chat) opens in place.
    const onAppLink = (e: Event) => setDeepLink(readDeepLink((e as CustomEvent<string>).detail));
    window.addEventListener('open-app-link', onAppLink);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('open-app-link', onAppLink);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, []);
  useEffect(() => {
    if (!deepLink) return;
    if (deepLink === 'chat') {
      setThread(null);
      setView('chat');
      setDeepLink(null);
      history.replaceState(null, '', '/');
      return;
    }
    if ('trip' in deepLink) {
      setThread(null);
      go('trips');
      setTripId(deepLink.trip);
      setTripCat(deepLink.cat);
      setDeepLink(null);
      history.replaceState(null, '', '/');
      return;
    }
    const list = deepLink.type === 'item' ? items : deepLink.type === 'task' ? tasks : events;
    if (list === undefined) return; // wait for data
    const target = list.find((x) => x.id === deepLink.id) as { name?: string; title?: string } | undefined;
    setThread({ ...deepLink, title: target?.name ?? target?.title ?? '' });
    go(deepLink.type === 'item' ? 'list' : deepLink.type === 'task' ? 'tasks' : 'calendar');
    setDeepLink(null);
    history.replaceState(null, '', '/');
  }, [deepLink, items, tasks, events]);

  // Swipe sideways to move between the bottom-bar screens. Deliberately firm:
  // a long, fast, clearly horizontal swipe, never inside sheets, inputs or
  // things that scroll sideways, so scrolling a list never switches screens.
  const overlayOpen = Boolean(thread || settingsOpen || scheduleFor || birthdayOpen !== undefined || view === 'trips');
  useEffect(() => {
    if (overlayOpen) return;
    let start: { x: number; y: number; t: number } | null = null;
    const blocked = (el: EventTarget | null) =>
      el instanceof Element && Boolean(el.closest('input, textarea, select, .sheet-backdrop, .zoom-viewer, .chips, .month-grid, .bottom-nav, [data-no-swipe]'));
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && !blocked(e.target) && t.clientX > 24 && t.clientX < window.innerWidth - 24 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
    };
    const onEnd = (e: TouchEvent) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const fast = Date.now() - start.t < 900;
      start = null;
      if (!fast || Math.abs(dx) < Math.max(80, window.innerWidth * 0.25) || Math.abs(dx) < Math.abs(dy) * 2) return;
      if (document.body.classList.contains('kb-open')) return;
      // RTL: the next screen sits to the left, so a right-to-left swipe moves forward.
      setView((v) => {
        const i = VIEWS.findIndex((x) => x.id === v) + (dx < 0 ? 1 : -1);
        return i >= 0 && i < VIEWS.length ? VIEWS[i].id : v;
      });
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
    };
  }, [overlayOpen]);

  useEffect(() => {
    const onError = () => setWriteError('שינוי אחד לא נשמר בשרת. ייתכן שההרשאות שלך השתנו.');
    window.addEventListener('write-error', onError);
    return () => window.removeEventListener('write-error', onError);
  }, []);

  // iOS keeps fixed elements behind the on-screen keyboard; track its height
  // so the bottom add box rides above it and the nav bar hides while typing.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb', `${kb}px`);
      document.body.classList.toggle('kb-open', kb > 80);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  const commentCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of targetComments ?? []) {
      if (c.targetType === 'chat') continue;
      const k = commentKey(c.targetType, c.targetId);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [targetComments]);

  const itemPhotos = useItemPhotos(familyId);

  const pendingCount = [items, tasks, events, comments, lists, listEntries, birthdays, trips].reduce((n, rows) => n + (rows?.filter((r) => r.pending).length ?? 0), 0);
  const requestCount = requests?.length ?? 0;
  const title = view === 'trips' ? 'טיולים' : VIEWS.find((v) => v.id === view)!.label;

  // The chat counts as read up to its newest message whenever it is open;
  // on a phone that never opened it, everything already there counts as read.
  const newestChat = useMemo(() => Math.max(0, ...(comments ?? []).map((c) => c.createdAt?.toMillis() ?? 0)), [comments]);
  const [chatSeen, setChatSeen] = useState<number | null>(readChatSeen);
  useEffect(() => {
    if (comments === undefined || (view !== 'chat' && chatSeen !== null) || newestChat === chatSeen) return;
    setChatSeen(newestChat);
    try {
      localStorage.setItem(CHAT_SEEN_KEY, String(newestChat));
    } catch {
      /* optional */
    }
  }, [view, comments, newestChat, chatSeen]);
  const unreadChat = chatSeen === null ? 0 : (comments ?? []).filter((c) => c.authorUid !== me.id && (c.createdAt?.toMillis() ?? 0) > chatSeen).length;

  return (
    <FamilyContext.Provider
      value={{
        familyId,
        me,
        members: members ?? [],
        commentCounts,
        itemPhotos,
        openComments: (type, id, t) => setThread({ type, id, title: t }),
      }}
    >
      <div className="app">
        <ConfirmHost />
        <header className="topbar">
          <h1 className="with-logo">
            {view === 'home' ? (
              <span className="logo-home">
                <BrandLogo className="title-logo" size={34} />
              </span>
            ) : (
              // On every other screen the logo is the way back home.
              <button type="button" className="logo-home" aria-label="חזרה למסך הבית" onClick={() => go('home')}>
                <BrandLogo className="title-logo" size={34} />
              </button>
            )}
            {title}
          </h1>
          <SyncBadge online={online} pending={pendingCount} />
          <button className="icon-button" aria-label="הגדרות" onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" />
            {requestCount > 0 && <span className="dot" aria-label={`${requestCount} בקשות הצטרפות`} />}
          </button>
        </header>

        {isAdmin && requestCount > 0 && (
          <button className="banner" onClick={() => setSettingsOpen(true)}>
            {requestCount === 1 ? 'בקשת הצטרפות אחת ממתינה לאישורך' : `${requestCount} בקשות הצטרפות ממתינות לאישורך`}
          </button>
        )}
        {writeError && (
          <button className="banner error-banner" onClick={() => setWriteError('')}>
            {writeError}
          </button>
        )}

        <ErrorBoundary resetKey={view}>
        {view === 'home' && <Dashboard items={items} trips={trips} events={events} schedules={schedules} lists={generalLists} birthdays={birthdays} unreadChat={unreadChat} go={go} openSchedule={setScheduleFor} openList={(id) => { setListId(id); if (!id) setNoteFolder(null); setView('lists'); }} />}
        {view === 'list' && <ShoppingList familyId={familyId} familyName={family?.name} items={items} deptOrder={family?.deptOrder} page={shopPage} setPage={setShopPage} />}
        {view === 'calendar' && (
          <main className="list-page planner">
            <CalendarView events={events} tasks={tasks} birthdays={birthdays} trips={trips} openTrip={(id) => { go('trips'); setTripId(id); }} openBirthdays={(id, newOn) => { setBirthdayNew(newOn); setBirthdayOpen(id); }} tasksOpen={tasksOpen} setTasksOpen={setTasksOpen} openSchedule={() => setScheduleFor(defaultScheduleUid(schedules, (members ?? []).map((m) => m.id), me.id))} />
          </main>
        )}
        {view === 'trips' && <TripsView trips={trips} docs={tripDocs} links={tripLinks} packLists={packLists} entries={listEntries} openId={tripId} setOpenId={(id) => { setTripId(id); setTripCat(null); }} openCat={tripCat} />}
        {view === 'lists' && <ListsView lists={generalLists} entries={listEntries} openId={listId} setOpenId={setListId} folder={noteFolder} setFolder={setNoteFolder} />}
        {view === 'chat' && <ChatView comments={comments} hasOlder={(comments?.length ?? 0) >= chatSize} showOlder={() => setChatSize((n) => n + CHAT_PAGE)} items={items} tasks={tasks} events={events} lists={generalLists} listEntries={listEntries} go={go} openList={(id) => { setListId(id); setView('lists'); }} />}
        </ErrorBoundary>

        {view !== 'trips' && soonTrips.map((t) => <TripPrefetch key={t.id} trip={t} docs={(tripDocs ?? []).filter((d) => d.tripId === t.id)} />)}

        <nav className="bottom-nav" aria-label="ניווט">
          {VIEWS.map((v) => (
            <button key={v.id} className={view === v.id ? 'active' : ''} aria-current={view === v.id ? 'page' : undefined} onClick={() => {
                // Tapping "פתקים" again goes back to the library.
                if (v.id === 'lists' && view === 'lists') { setListId(null); setNoteFolder(null); }
                // "קניות" always opens on the four squares.
                if (v.id === 'list') setShopPage('menu');
                setView(v.id);
                setTasksOpen(false);
              }}>
              <Icon name={v.icon} />
              {v.label}
            </button>
          ))}
        </nav>

        {thread && (
          <CommentsSheet type={thread.type} targetId={thread.id} title={thread.title} comments={targetComments ?? []} onClose={() => setThread(null)} />
        )}

        {birthdayOpen !== undefined && <BirthdaysSheet birthdays={birthdays} initialId={birthdayOpen} newOn={birthdayNew} onClose={() => setBirthdayOpen(undefined)} />}

        {scheduleFor && <ScheduleSheet schedules={schedules} initialUid={scheduleFor} onClose={() => setScheduleFor(null)} />}

        {settingsOpen && (
          <FamilySettings
            familyId={familyId}
            me={me}
            familyName={family?.name}
            deptOrder={family?.deptOrder}
            pendingWrites={pendingCount}
            startScreen={readCachedStart() ?? (isScreen(startScreen) ? startScreen : 'home')}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </div>
    </FamilyContext.Provider>
  );
}

const CHAT_SEEN_KEY = 'chatSeenAt';

/** When this phone last saw the chat (its newest message's time), or null if never. */
function readChatSeen(): number | null {
  try {
    const v = localStorage.getItem(CHAT_SEEN_KEY);
    return v === null ? null : Number(v) || 0;
  } catch {
    return null;
  }
}

function SyncBadge({ online, pending }: { online: boolean; pending: number }) {
  if (!online) {
    return (
      <span className="sync offline" role="status">
        אין חיבור{pending > 0 ? ` · ${pending} ממתינים` : ''}
      </span>
    );
  }
  if (pending > 0) {
    return (
      <span className="sync pending" role="status">
        מסנכרן {pending}…
      </span>
    );
  }
  return (
    <span className="sync ok" role="status" aria-label="הכול מסונכרן">
      ✓
    </span>
  );
}

type DeepLink = { type: Exclude<TargetType, 'chat'>; id: string } | 'chat' | { trip: string; cat: string | null };

function readDeepLink(href: string): DeepLink | null {
  const q = new URL(href, location.origin).searchParams;
  if (q.get('open') === 'chat') return 'chat';
  // A shared link to a trip's category (e.g. all its flights).
  if (q.get('open') === 'trip') return readTripLink(new URL(href, location.origin).href);
  const type = q.get('type');
  const id = q.get('id');
  if (q.get('open') !== 'comments' || !id || !['item', 'task', 'event'].includes(type ?? '')) return null;
  return { type: type as Exclude<TargetType, 'chat'>, id };
}
