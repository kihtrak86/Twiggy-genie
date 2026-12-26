/**
 * Deterministic city center coordinates derived from dataset restaurant centroids.
 * Used as default user delivery coordinates when a user signs up or gets an eval token
 * with only a city name.
 */
export const CITY_CENTROIDS = {
    bengaluru: {
        lat: 12.96801,
        lng: 77.5871,
        defaultAddress: 'MG Road, Bengaluru',
    },
    mumbai: {
        lat: 19.05897,
        lng: 72.87822,
        defaultAddress: 'Bandra Kurla Complex, Mumbai',
    },
    delhi: {
        lat: 28.62248,
        lng: 77.21457,
        defaultAddress: 'Connaught Place, New Delhi',
    },
    hyderabad: {
        lat: 17.38923,
        lng: 78.48036,
        defaultAddress: 'Banjara Hills, Hyderabad',
    },
    pune: {
        lat: 18.51159,
        lng: 73.87447,
        defaultAddress: 'Koregaon Park, Pune',
    },
    chennai: {
        lat: 13.06893,
        lng: 80.27467,
        defaultAddress: 'Nungambakkam, Chennai',
    },
};
export function getCityCoords(city) {
    const key = city.trim().toLowerCase();
    return CITY_CENTROIDS[key] ?? CITY_CENTROIDS.hyderabad;
}
