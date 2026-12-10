import { generateLeafletHtml } from '../utils/leafletMapHtml';
import { getMapLimitForZoom } from '../utils/mapViewportManager';
import { clampToIndiaLatLng, isInsideIndiaLatLng } from '../services/location/distance';

describe('India-only map bounds, smoothness & distance calibration', () => {
  it('accepts India coordinates and rejects coordinates outside India', () => {
    // Jabalpur, Delhi, Mumbai (coastal), Gateway of India, Rameswaram, Port Blair
    expect(isInsideIndiaLatLng(23.1815, 79.9864)).toBe(true);
    expect(isInsideIndiaLatLng(28.6139, 77.209)).toBe(true);
    expect(isInsideIndiaLatLng(19.076, 72.8777)).toBe(true);
    expect(isInsideIndiaLatLng(18.922, 72.8347)).toBe(true);
    expect(isInsideIndiaLatLng(9.2876, 79.3129)).toBe(true);
    expect(isInsideIndiaLatLng(11.6234, 92.7265)).toBe(true);

    // Neighboring countries / foreign locations
    expect(isInsideIndiaLatLng(27.7172, 85.324)).toBe(false); // Kathmandu, Nepal
    expect(isInsideIndiaLatLng(31.5204, 74.3587)).toBe(false); // Lahore, Pakistan
    expect(isInsideIndiaLatLng(23.8103, 90.4125)).toBe(false); // Dhaka, Bangladesh
    expect(isInsideIndiaLatLng(6.9271, 79.8612)).toBe(false); // Colombo, Sri Lanka
    expect(isInsideIndiaLatLng(40.7128, -74.006)).toBe(false); // New York
    expect(isInsideIndiaLatLng(51.5072, -0.1276)).toBe(false); // London
    expect(isInsideIndiaLatLng(1.3521, 103.8198)).toBe(false); // Singapore
    expect(isInsideIndiaLatLng(35.6762, 139.6503)).toBe(false); // Tokyo
  });

  it('clamps out-of-bounds coordinates back inside India bounds', () => {
    const clamped = clampToIndiaLatLng(51.5, -0.1);
    expect(clamped.latitude).toBeGreaterThanOrEqual(6.4);
    expect(clamped.latitude).toBeLessThanOrEqual(37.6);
    expect(clamped.longitude).toBeGreaterThanOrEqual(67.8);
    expect(clamped.longitude).toBeLessThanOrEqual(97.6);
  });

  it('caps map marker query limits by zoom tier to prevent lag', () => {
    expect(getMapLimitForZoom(5)).toBeLessThanOrEqual(100);
    expect(getMapLimitForZoom(9)).toBeLessThanOrEqual(160);
    expect(getMapLimitForZoom(12)).toBeLessThanOrEqual(240);
    expect(getMapLimitForZoom(16)).toBeLessThanOrEqual(320);
  });

  it('enforces India-only minZoom, dedicated mask pane, and throttled tiles in Leaflet HTML', () => {
    const html = generateLeafletHtml();
    expect(html).toContain('minZoom: 5');
    expect(html).toContain('maxBoundsViscosity: 1.0');
    expect(html).toContain("map.createPane('indiaMaskPane')");
    expect(html).toContain('updateWhenIdle: true');
    expect(html).toContain('updateWhenZooming: false');
    expect(html).toContain('function isInsideIndia(lat, lng)');
  });
});
