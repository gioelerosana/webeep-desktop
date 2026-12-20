import { describe, expect, it, vi } from 'vitest';
import { createMoodleClient, type FetchLike, type MoodleClient } from './client.js';
import { MoodleApiError, MoodleResponseShapeError } from './errors.js';
import {
  authenticatedFileUrl,
  getCourseContents,
  getCourseModule,
  getCourses,
  getNotifications,
  getUpcomingEvents,
  markAllNotificationsRead,
  markNotificationRead,
  setCourseFavourite,
} from './endpoints.js';
import { resolveModuleFilePath } from './files.js';
import actionEventsFixture from './__fixtures__/action-events.json';
import courseContentsFixture from './__fixtures__/course-contents.json';
import courseContentsFolderSubfoldersFixture from './__fixtures__/course-contents-folder-subfolders.json';
import courseContentsNullFilepathFixture from './__fixtures__/course-contents-null-filepath.json';
import coursesFixture from './__fixtures__/courses-by-timeline.json';
import notificationsFixture from './__fixtures__/popup-notifications.json';
import notificationsRichFixture from './__fixtures__/popup-notifications-rich.json';
import courseModuleFixture from './__fixtures__/course-module.json';
import setFavouriteOkFixture from './__fixtures__/set-course-favourite-ok.json';
import setFavouriteWarningFixture from './__fixtures__/set-course-favourite-warning.json';

const SITE_URL = 'https://webeep.polimi.it';
const TOKEN = 'token-di-prova';
const USER_ID = 1234;
const COURSE_ID = 101;
const SECOND_COURSE_ID = 102;
const NOTIFICATION_ID = 3001;
const RICH_NOTIFICATION_ID = 3101;
const SENDER_USER_ID = 42;
const TIMEREAD_SECONDS = 1725510000;
const CMID = 9002;
const MODULE_TYPE = 'forum';
const MODULE_SECTION = 1;
const EVENT_NAME = 'Consegna esercizio 1';
const FILE_SIZE_BYTES = 20480;
const MS_PER_SECOND = 1000;
const FROM_SECONDS = 1729600000;
const NOW_MS = FROM_SECONDS * MS_PER_SECOND;
const DEFAULT_LIMIT = 50;
const UNREAD_COUNT = 1;
const HTTP_OK = 200;
const FILE_URL = `${SITE_URL}/pluginfile.php/1/mod_resource/content/1/dispensa.pdf`;
const COURSE_IMAGE_URL = `${SITE_URL}/pluginfile.php/101/course/overviewfiles/am1.jpg`;
const SVG_COURSE_IMAGE = 'data:image/svg+xml;base64,PHN2Zy8+';
const DEFAULT_CLASSIFICATION = 'inprogress';
const PAST_CLASSIFICATION = 'past';
const MARK_ALL_READ_FUNCTION = 'core_message_mark_all_notifications_as_read';
const GET_COURSE_MODULE_FUNCTION = 'core_course_get_course_module';
const SET_FAVOURITE_FUNCTION = 'core_course_set_favourite_courses';
const SET_FAVOURITE_WARNING_CODE = 'invalidcourse';
const SET_FAVOURITE_WARNING_MESSAGE = 'Corso non trovato o non accessibile';
const MOODLE_TRUE = '1';
const MOODLE_FALSE = '0';
const NESTED_FOLDER_FILE_COUNT = 5;

type RecordedRequest = { readonly url: string; readonly init: RequestInit };

/** Un `fetch` finto che registra le richieste e risponde sempre con `body`. */
const fakeFetch = (body: unknown): { readonly fetchFn: FetchLike; readonly requests: readonly RecordedRequest[] } => {
  const requests: RecordedRequest[] = [];
  const fetchFn: FetchLike = (url, init) => {
    requests.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status: HTTP_OK }));
  };
  return { fetchFn, requests };
};

const clientWith = (body: unknown): { readonly client: MoodleClient; readonly requests: readonly RecordedRequest[] } => {
  const { fetchFn, requests } = fakeFetch(body);
  return { client: createMoodleClient({ siteUrl: SITE_URL, token: TOKEN, fetch: fetchFn }), requests };
};

const onlyRequest = (requests: readonly RecordedRequest[]): RecordedRequest => {
  const [request] = requests;
  if (!request) throw new Error('nessuna richiesta inviata al fetch finto');
  return request;
};

const formOf = (requests: readonly RecordedRequest[]): URLSearchParams =>
  new URLSearchParams(String(onlyRequest(requests).init.body));

describe('getCourses', () => {
  it('invia la classificazione e restituisce l\'elenco dei corsi', async () => {
    const { client, requests } = clientWith(coursesFixture);

    const courses = await getCourses(client, PAST_CLASSIFICATION);

    expect(formOf(requests).get('classification')).toBe(PAST_CLASSIFICATION);
    expect(courses.map((course) => course.id)).toEqual([COURSE_ID, SECOND_COURSE_ID]);
  });

  it('usa "inprogress" se la classificazione non è indicata', async () => {
    const { client, requests } = clientWith(coursesFixture);

    await getCourses(client);

    expect(formOf(requests).get('classification')).toBe(DEFAULT_CLASSIFICATION);
  });

  it('converte isfavourite e hidden in booleani', async () => {
    const { client } = clientWith(coursesFixture);

    const [inProgress, introductory] = await getCourses(client);

    expect(inProgress?.isfavourite).toBe(true);
    expect(introductory?.isfavourite).toBe(false);
    expect(introductory?.hidden).toBe(false);
  });

  it('legge courseimage come URL di WeBeep, e la lascia assente se il corso non ne ha una', async () => {
    const { client } = clientWith(coursesFixture);

    const [withImage, withoutImage] = await getCourses(client);

    expect(withImage?.courseimage).toBe(COURSE_IMAGE_URL);
    expect(withoutImage?.courseimage).toBeUndefined();
  });

  it('conserva il data URI SVG che Moodle genera per i corsi senza immagine', async () => {
    const { client } = clientWith({
      courses: [{ id: COURSE_ID, fullname: 'Analisi Matematica I', shortname: 'AM1', courseimage: SVG_COURSE_IMAGE }],
    });

    const [course] = await getCourses(client);

    expect(course?.courseimage).toBe(SVG_COURSE_IMAGE);
  });
});

describe('getCourseContents', () => {
  it('invia courseid', async () => {
    const { client, requests } = clientWith(courseContentsFixture);

    await getCourseContents(client, COURSE_ID);

    expect(formOf(requests).get('courseid')).toBe(String(COURSE_ID));
  });

  it('trasforma i booleani 0/1 di Moodle in boolean', async () => {
    const { client } = clientWith(courseContentsFixture);

    const [section, hiddenSection] = await getCourseContents(client, COURSE_ID);
    const [resource] = section?.modules ?? [];

    expect(section?.visible).toBe(true);
    expect(hiddenSection?.visible).toBe(false);
    expect(hiddenSection?.uservisible).toBe(false);
    expect(resource?.visible).toBe(true);
    expect(resource?.uservisible).toBe(false);
  });

  it('applica i default quando i campi mancano', async () => {
    const { client } = clientWith(courseContentsFixture);

    const [section] = await getCourseContents(client, COURSE_ID);
    const forumModule = section?.modules[1];

    expect(forumModule?.uservisible).toBe(true);
    expect(forumModule?.contents).toEqual([]);
  });

  it('mantiene i file dei moduli con i loro campi', async () => {
    const { client } = clientWith(courseContentsFixture);

    const [section] = await getCourseContents(client, COURSE_ID);
    const [file] = section?.modules[0]?.contents ?? [];

    expect(file).toMatchObject({ filename: 'dispensa.pdf', filesize: FILE_SIZE_BYTES, mimetype: 'application/pdf' });
  });

  // Regressione: WeBeep manda `filepath: null` sui file; prima lo schema rifiutava l'intero corso.
  it('accetta filepath null (file di risorse e cartelle) e lo rende undefined', async () => {
    const { client } = clientWith(courseContentsNullFilepathFixture);

    const sections = await getCourseContents(client, COURSE_ID);
    const [resource, folder] = sections[0]?.modules ?? [];

    expect(sections).toHaveLength(1);
    expect(resource?.contents[0]).toMatchObject({ filename: 'appunti-esempio.pdf', filepath: undefined });
    expect(folder?.contents[0]).toMatchObject({ filename: 'slide-esempio.pptx', filepath: undefined });
  });

  it('preserva sottocartelle annidate e file omonimi in un modulo folder, incluso il fallback da fileurl', async () => {
    const { client } = clientWith(courseContentsFolderSubfoldersFixture);

    const sections = await getCourseContents(client, COURSE_ID);
    const folder = sections[0]?.modules[0];
    const contents = folder?.contents ?? [];

    expect(folder?.modname).toBe('folder');
    expect(contents).toHaveLength(NESTED_FOLDER_FILE_COUNT);
    expect(contents.map((file) => ({ filename: file.filename, path: resolveModuleFilePath(file) }))).toEqual([
      { filename: 'programma.pdf', path: '/' },
      { filename: 'esercizi.pdf', path: '/Settimana 1/' },
      { filename: 'esercizi.pdf', path: '/Settimana 1/Soluzioni/' },
      { filename: 'esercizi.pdf', path: '/Settimana 2/' },
      { filename: 'appunti.pdf', path: '/Settimana 2/Extra à/' },
    ]);
  });
});

describe('getUpcomingEvents', () => {
  it('invia timesortfrom e limitnum di default', async () => {
    const { client, requests } = clientWith(actionEventsFixture);

    await getUpcomingEvents(client, { fromSeconds: FROM_SECONDS });

    const form = formOf(requests);
    expect(form.get('timesortfrom')).toBe(String(FROM_SECONDS));
    expect(form.get('limitnum')).toBe(String(DEFAULT_LIMIT));
  });

  it('senza fromSeconds usa l\'istante corrente', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    try {
      const { client, requests } = clientWith(actionEventsFixture);

      await getUpcomingEvents(client);

      expect(formOf(requests).get('timesortfrom')).toBe(String(FROM_SECONDS));
    } finally {
      vi.useRealTimers();
    }
  });

  it('restituisce gli eventi con actionable come booleano', async () => {
    const { client } = clientWith(actionEventsFixture);

    const [event] = await getUpcomingEvents(client, { fromSeconds: FROM_SECONDS });

    expect(event?.name).toBe(EVENT_NAME);
    expect(event?.action?.actionable).toBe(true);
  });
});

describe('getNotifications', () => {
  it('invia useridto con limit e offset di default', async () => {
    const { client, requests } = clientWith(notificationsFixture);

    await getNotifications(client, { userId: USER_ID });

    const form = formOf(requests);
    expect(form.get('useridto')).toBe(String(USER_ID));
    expect(form.get('limit')).toBe(String(DEFAULT_LIMIT));
    expect(form.get('offset')).toBe('0');
  });

  it('restituisce notifiche e contatore non letti con read booleano', async () => {
    const { client } = clientWith(notificationsFixture);

    const page = await getNotifications(client, { userId: USER_ID });
    const [unread, read] = page.notifications;

    expect(page.unreadcount).toBe(UNREAD_COUNT);
    expect(unread).toMatchObject({ id: NOTIFICATION_ID, read: false });
    expect(read?.read).toBe(true);
  });

  it('conserva corpo, componentlabel, customdata, timeread e useridfrom delle notifiche complete', async () => {
    const { client } = clientWith(notificationsRichFixture);

    const page = await getNotifications(client, { userId: USER_ID });
    const [forum, assign] = page.notifications;

    expect(forum?.id).toBe(RICH_NOTIFICATION_ID);
    expect(forum?.fullmessagehtml).toContain('Mario Rossi');
    expect(forum?.fullmessage).toContain('Analisi Matematica I');
    expect(forum?.text).toContain('Forum avvisi');
    expect(forum?.componentlabel).toBe('Forum');
    expect(forum?.customdata).toBe('{"cmid":9002,"postid":31}');
    expect(forum?.useridfrom).toBe(SENDER_USER_ID);
    expect(forum?.timeread).toBeNull();
    expect(assign?.timeread).toBe(TIMEREAD_SECONDS);
  });

  // Le notifiche già viste (senza corpo né customdata) devono continuare a passare.
  it('una notifica senza i campi nuovi resta valida', async () => {
    const { client } = clientWith(notificationsFixture);

    const page = await getNotifications(client, { userId: USER_ID });
    const [unread] = page.notifications;

    expect(unread?.id).toBe(NOTIFICATION_ID);
    expect(unread?.text).toBeUndefined();
    expect(unread?.fullmessage).toBeUndefined();
    expect(unread?.componentlabel).toBeUndefined();
    expect(unread?.customdata).toBeUndefined();
    expect(unread?.timeread).toBeUndefined();
    expect(unread?.useridfrom).toBeUndefined();
  });
});

describe('getCourseModule', () => {
  it('invia cmid e restituisce il corso e il modulo che lo contengono', async () => {
    const { client, requests } = clientWith(courseModuleFixture);

    const module = await getCourseModule(client, CMID);

    const form = formOf(requests);
    expect(form.get('wsfunction')).toBe(GET_COURSE_MODULE_FUNCTION);
    expect(form.get('cmid')).toBe(String(CMID));
    expect(module).toMatchObject({ id: CMID, course: COURSE_ID, modname: MODULE_TYPE, sectionnum: MODULE_SECTION });
    expect(module.uservisible).toBe(true);
  });

  it('accetta una risposta con warnings', async () => {
    const { client } = clientWith({
      ...courseModuleFixture,
      warnings: [{ item: 'cm', itemid: CMID, warningcode: 'unused', message: 'Avviso non bloccante' }],
    });

    await expect(getCourseModule(client, CMID)).resolves.toMatchObject({ id: CMID });
  });

  it('una risposta senza cm diventa errore di forma', async () => {
    const { client } = clientWith({ warnings: [] });

    await expect(getCourseModule(client, CMID)).rejects.toBeInstanceOf(MoodleResponseShapeError);
  });
});

describe('markNotificationRead', () => {
  it('invia notificationid e timeread', async () => {
    const { client, requests } = clientWith({ notificationid: NOTIFICATION_ID });

    await markNotificationRead(client, NOTIFICATION_ID);

    const form = formOf(requests);
    expect(form.get('notificationid')).toBe(String(NOTIFICATION_ID));
    expect(form.has('timeread')).toBe(true);
  });
});

describe('markAllNotificationsRead', () => {
  it('invia la funzione di Moodle con useridto e senza filtri extra', async () => {
    const { client, requests } = clientWith(true);

    await markAllNotificationsRead(client, USER_ID);

    const form = formOf(requests);
    expect(form.get('wsfunction')).toBe(MARK_ALL_READ_FUNCTION);
    expect(form.get('useridto')).toBe(String(USER_ID));
    expect(form.has('useridfrom')).toBe(false);
    expect(form.has('timecreatedto')).toBe(false);
  });

  it('accetta la conferma true di Moodle', async () => {
    const { client } = clientWith(true);

    await expect(markAllNotificationsRead(client, USER_ID)).resolves.toBeUndefined();
  });

  it('una risposta false non è attesa e diventa errore di forma', async () => {
    const { client } = clientWith(false);

    await expect(markAllNotificationsRead(client, USER_ID)).rejects.toBeInstanceOf(MoodleResponseShapeError);
  });
});

describe('setCourseFavourite', () => {
  it('invia courses[0][id] e courses[0][favourite] come 1 per aggiungere', async () => {
    const { client, requests } = clientWith(setFavouriteOkFixture);

    await setCourseFavourite(client, COURSE_ID, true);

    const form = formOf(requests);
    expect(form.get('wsfunction')).toBe(SET_FAVOURITE_FUNCTION);
    expect(form.get('courses[0][id]')).toBe(String(COURSE_ID));
    expect(form.get('courses[0][favourite]')).toBe(MOODLE_TRUE);
    expect(form.has('courses')).toBe(false);
  });

  it('invia favourite come 0 per togliere dai preferiti', async () => {
    const { client, requests } = clientWith(setFavouriteOkFixture);

    await setCourseFavourite(client, COURSE_ID, false);

    expect(formOf(requests).get('courses[0][favourite]')).toBe(MOODLE_FALSE);
  });

  it('con warnings vuoti si risolve senza valore', async () => {
    const { client } = clientWith(setFavouriteOkFixture);

    await expect(setCourseFavourite(client, COURSE_ID, true)).resolves.toBeUndefined();
  });

  // Moodle risponde 200 con un warning quando non applica il cambio: non deve passare per successo.
  it('un warning diventa MoodleApiError con il codice di Moodle', async () => {
    const { client } = clientWith(setFavouriteWarningFixture);

    const error: unknown = await setCourseFavourite(client, COURSE_ID, true).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MoodleApiError);
    expect(error).toMatchObject({
      errorCode: SET_FAVOURITE_WARNING_CODE,
      wsfunction: SET_FAVOURITE_FUNCTION,
      message: SET_FAVOURITE_WARNING_MESSAGE,
    });
  });
});

describe('authenticatedFileUrl', () => {
  it('aggiunge il token preservando la query esistente', () => {
    const url = new URL(authenticatedFileUrl(`${FILE_URL}?forcedownload=1`, TOKEN));

    expect(url.searchParams.get('forcedownload')).toBe('1');
    expect(url.searchParams.get('token')).toBe(TOKEN);
    expect(url.pathname).toBe(new URL(FILE_URL).pathname);
  });

  it('senza query aggiunge solo il token', () => {
    expect(authenticatedFileUrl(FILE_URL, TOKEN)).toBe(`${FILE_URL}?token=${TOKEN}`);
  });

  it('sostituisce un token già presente senza duplicarlo', () => {
    const url = new URL(authenticatedFileUrl(`${FILE_URL}?token=vecchio`, TOKEN));

    expect(url.searchParams.getAll('token')).toEqual([TOKEN]);
  });
});
