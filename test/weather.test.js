const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { fetchOpenMeteo } = require('../open-meteo');

const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

const RESULTS = [
    { name: 'Manchester', country_code: 'GB', country: 'United Kingdom', admin1: 'England', latitude: 53, longitude: -2 },
    { name: 'Manchester', country_code: 'US', country: 'United States', admin1: 'New Hampshire', latitude: 43, longitude: -71 }
];

function fakeFetch(current = {}) {
    const urls = [];
    global.fetch = async (url) => {
        urls.push(new URL(url));
        const body = url.includes('geocoding')
            ? { results: RESULTS }
            : { current: { temperature_2m: 10.4, relative_humidity_2m: 80, weather_code: 61, is_day: 1, wind_speed_10m: 3, ...current } };
        return { ok: true, status: 200, json: async () => body };
    };
    return urls;
}

test('finds the right city and converts the result', async () => {
    const urls = fakeFetch({ is_day: 0 });
    const weather = await fetchOpenMeteo('Manchester, New Hampshire, US');
    assert.equal(urls[1].searchParams.get('latitude'), '43');
    assert.deepEqual(weather, {
        success: true, location: 'Manchester', country: 'US', temperature: 10, description: 'light rain',
        icon: '10n', humidity: 80, windSpeed: 3, units: 'metric'
    });
    assert.equal((await fetchOpenMeteo('Manchester,UK')).country, 'GB');
});

test('uses the chosen units', async () => {
    const urls = fakeFetch();
    assert.equal((await fetchOpenMeteo('Manchester', 'standard')).temperature, 284);
    await fetchOpenMeteo('Manchester', 'imperial');
    assert.equal(urls.at(-1).searchParams.get('temperature_unit'), 'fahrenheit');
});

test('reports a place it cannot find', async () => {
    fakeFetch();
    assert.equal((await fetchOpenMeteo('Manchester,FR')).success, false);
    assert.equal((await fetchOpenMeteo('')).success, false);
});
