/**
 * Pretend the device speaks another language. Every call that names no locale
 * (`toLocaleDateString()`, `toLocaleTimeString(undefined, …)`,
 * `toLocaleString([], …)`, `Intl.DateTimeFormat()`) then formats in `locale`,
 * as it would on a Russian or British phone; a call that names one is untouched.
 *
 * Node reads its default locale once, from the environment, so a test cannot
 * switch it any other way.
 *
 * @param {string} locale e.g. `'ru-RU'`
 * @returns {() => void} puts the real methods back
 */
export function pretendDeviceLocale(locale) {
    const chosen = (requested) => (
        requested === undefined || (Array.isArray(requested) && requested.length === 0) ? locale : requested
    );
    const RealDateTimeFormat = Intl.DateTimeFormat;
    const patched = [
        [Date.prototype, 'toLocaleDateString'],
        [Date.prototype, 'toLocaleTimeString'],
        [Date.prototype, 'toLocaleString'],
        [Number.prototype, 'toLocaleString'],
    ].map(([owner, name]) => {
        const real = owner[name];
        owner[name] = function withDeviceLocale(requested, options) {
            return real.call(this, chosen(requested), options);
        };
        return () => { owner[name] = real; };
    });

    function DeviceDateTimeFormat(requested, options) {
        return new RealDateTimeFormat(chosen(requested), options);
    }
    DeviceDateTimeFormat.prototype = RealDateTimeFormat.prototype;
    DeviceDateTimeFormat.supportedLocalesOf = RealDateTimeFormat.supportedLocalesOf;
    Intl.DateTimeFormat = DeviceDateTimeFormat;

    return () => {
        patched.forEach((restore) => restore());
        Intl.DateTimeFormat = RealDateTimeFormat;
    };
}
