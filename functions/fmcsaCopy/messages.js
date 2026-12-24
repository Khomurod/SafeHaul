/**
 * What the alert chat hears about the copy of FMCSA's census, in the owner's
 * plain Russian.
 */

/** Why no copy was made, by `CensusError` code; `http_<status>` is worded below. */
const REASONS = Object.freeze({
    no_answer: 'FMCSA не ответила',
    broke_off: 'загрузка оборвалась',
    csv_cut_short: 'файл пришёл не целиком',
    too_slow: 'FMCSA отдаёт файл слишком медленно',
    too_few_carriers: 'в файле меньше компаний, чем должно быть',
    unreadable_rows: 'часть файла не читается',
    csv_row_too_long: 'часть файла не читается',
    columns_missing: 'FMCSA изменила вид файла',
    columns_empty: 'в файле нет названий или почты',
    stopped: 'загрузка не успела закончиться',
    copy_differs: 'готовая копия не совпала со скачанным файлом',
});

const count = (number) => Number(number).toLocaleString('ru-RU').replace(/\s/g, ' ');

function reasonText(code) {
    const status = /^http_(\d+)$/.exec(code)?.[1];
    if (status === '429') return 'FMCSA отказала: слишком много запросов';
    if (status) return `FMCSA отказала (ответ ${status})`;
    return REASONS[code] || 'ошибка на нашем сервере';
}

/** A new copy is in use. `live` is missing until it has been compared with the live census. */
function copyMessage({ carriers, expected, changes, check, live }) {
    return [
        `SafeHaul: копия базы FMCSA ${changes ? 'обновлена' : 'загружена'}. Компаний: ${count(carriers)}${expected ? `, у самой FMCSA ${count(expected)}` : ''}.`,
        ...(changes ? [`Новых: ${count(changes.added)}, изменились: ${count(changes.changed)}, исчезли: ${count(changes.removed)}.`] : []),
        `Проверка на ${check.companies} компаниях: по номеру USDOT нашлись ${check.byNumber}, по названию ${check.byName}.`,
        ...(live ? [live.asked > 0
            ? `С живой базой FMCSA полностью совпали ${live.same} из ${live.asked}.`
            : 'Сравнить с живой базой FMCSA не получилось: она не ответила.'] : []),
        'Следующее обновление через 3 месяца.',
    ].join('\n');
}

/** No copy was made. */
function failureMessage(code, hasCopy) {
    return [
        `SafeHaul: скачать базу FMCSA не получилось: ${reasonText(code)}.`,
        hasCopy ? 'Работает прежняя копия.' : 'Копии пока нет, поиск идёт как раньше, напрямую в FMCSA.',
        'Программа попробует ещё раз сама.',
    ].join('\n');
}

module.exports = { copyMessage, failureMessage };
