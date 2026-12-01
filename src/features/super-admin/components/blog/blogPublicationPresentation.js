/**
 * What Blog Posts says after **Run today's publication check** published
 * nothing new, which is usually correct: the day's article is out, it is not
 * due yet, the editor closed the day, or today has no article at all
 * (articles publish on Monday, Wednesday and Friday).
 *
 * A pure function (`blogPublicationPresentation.test.js`), kept out of the
 * view so the view stays a component. The facts come from
 * `runBlogPublicationNow`; a server older than the three-a-week schedule sends
 * neither `notPublicationDay` nor `nextPublicationDate`, and the words then
 * fall back to what that server can say.
 */

/** "Wednesday, Dec 2": a stored `YYYY-MM-DD` day, read as the calendar day it is. */
export function formatPublicationDay(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const noon = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(noon.getTime())) return null;
    return noon.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * The information line for a check that attempted nothing.
 *
 * @param {object} result `runBlogPublicationNow`'s answer
 * @returns {string}
 */
export function describeQuietCheck(result) {
    const next = formatPublicationDay(result?.nextPublicationDate);
    if (result?.notPublicationDay) {
        return 'Today is not a publication day. Articles publish on Monday, Wednesday and Friday from 07:00 Chicago time'
            + `${next ? `; the next is due ${next}` : ''}.`;
    }
    if (result?.dueCount === 0) return 'Nothing is due yet: the day’s article publishes from 07:00 Chicago time.';
    if (result?.daySkipped) {
        return 'Today has no article: the editor scored it below the quality bar after one revision. '
            + `The next one is due ${next ? `${next}, ` : 'on the next publication day, '}from 07:00 Chicago time.`;
    }
    return 'Today’s article is already published.';
}
