// Weather without an API key, from open-meteo.com. Results have the same shape
// as the OpenWeather ones, including its icon codes, so the dashboard can show either.
const TIMEOUT_MS = 10000;

// WMO weather codes -> description and OpenWeather icon number
const CONDITIONS = {
    0: ['clear sky', '01'], 1: ['mainly clear', '02'], 2: ['partly cloudy', '03'], 3: ['overcast', '04'],
    45: ['fog', '50'], 48: ['freezing fog', '50'],
    51: ['light drizzle', '09'], 53: ['drizzle', '09'], 55: ['heavy drizzle', '09'],
    56: ['light freezing drizzle', '09'], 57: ['freezing drizzle', '09'],
    61: ['light rain', '10'], 63: ['rain', '10'], 65: ['heavy rain', '10'],
    66: ['light freezing rain', '13'], 67: ['freezing rain', '13'],
    71: ['light snow', '13'], 73: ['snow', '13'], 75: ['heavy snow', '13'], 77: ['snow grains', '13'],
    80: ['light showers', '09'], 81: ['showers', '09'], 82: ['heavy showers', '09'],
    85: ['light snow showers', '13'], 86: ['snow showers', '13'],
    95: ['thunderstorm', '11'], 96: ['thunderstorm with hail', '11'], 99: ['thunderstorm with heavy hail', '11']
};
const COUNTRY_ALIASES = { uk: 'gb' };

const places = new Map(); // location text -> place, since cities don't move

async function getJson(url, params) {
    const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.reason || `HTTP ${response.status}`);
    return data;
}

// "City", "City,Country" or "City,Region,Country". Everything after the city has
// to match, so a typo gives an error rather than the weather somewhere else.
async function findPlace(location) {
    if (places.has(location)) return places.get(location);
    const [city, ...qualifiers] = location.split(',').map(part => part.trim()).filter(Boolean);
    if (!city) return null;

    const { results = [] } = await getJson('https://geocoding-api.open-meteo.com/v1/search', { name: city, count: 100, language: 'en' });
    const place = results.find(result => {
        const names = [result.country_code, result.country, result.admin1].filter(Boolean).map(name => name.toLowerCase());
        return qualifiers.every(qualifier => {
            const wanted = qualifier.toLowerCase();
            return names.includes(COUNTRY_ALIASES[wanted] || wanted);
        });
    });
    if (place) places.set(location, place);
    return place || null;
}

async function fetchOpenMeteo(location, units = 'metric') {
    const place = await findPlace(location);
    if (!place) {
        return { success: false, error: `Could not find "${location}". Try "City,Country", with any region written in full.` };
    }

    const imperial = units === 'imperial';
    const { current } = await getJson('https://api.open-meteo.com/v1/forecast', {
        latitude: place.latitude,
        longitude: place.longitude,
        current: 'temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
        temperature_unit: imperial ? 'fahrenheit' : 'celsius',
        wind_speed_unit: imperial ? 'mph' : 'ms'
    });
    const [description, icon] = CONDITIONS[current.weather_code] || ['unknown', '03'];

    return {
        success: true,
        location: place.name,
        country: place.country_code,
        temperature: Math.round(current.temperature_2m + (units === 'standard' ? 273.15 : 0)),
        description,
        icon: `${icon}${current.is_day ? 'd' : 'n'}`,
        humidity: current.relative_humidity_2m,
        windSpeed: current.wind_speed_10m,
        units
    };
}

module.exports = { fetchOpenMeteo };
