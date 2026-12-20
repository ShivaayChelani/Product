import fs from 'fs';
import path from 'path';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
}

describe('End-to-end routes & interactive button audit', () => {
  it('RewardsScreen navigates to AddHiddenGem (never non-existent HiddenGems route)', () => {
    const rootNav = readSrc('navigation/RootNavigator.tsx');
    expect(rootNav).toMatch(/name="AddHiddenGem"/);

    const rewards = readSrc('screens/RewardsScreen.tsx');
    expect(rewards).not.toMatch(/navigate\(['"]HiddenGems['"]\)/);
    expect(rewards).toMatch(/navigate\(['"]AddHiddenGem['"]\)/);
    expect(rewards).not.toMatch(/onToggleSave|favoriteBtn/);
  });

  it('HomeScreen, NearbyPlaceCard, SearchScreen, and reward cards do not show like/save heart buttons', () => {
    const home = readSrc('screens/HomeScreen.tsx');
    expect(home).not.toMatch(/heartButton|offerHeartBtn|toggleWishlistId|toggleSavedOfferId/);
    expect(home).toMatch(/addPhotoPaddingBottom=\{46\}/);

    const nearbyCard = readSrc('components/home/NearbyPlaceCard.tsx');
    expect(nearbyCard).not.toMatch(/heartBtn|heart-outline/);

    const featuredCard = readSrc('components/rewards/FeaturedOfferCard.tsx');
    expect(featuredCard).not.toMatch(/favoriteBtn|heart-outline/);

    const offerCard = readSrc('components/rewards/OfferCard.tsx');
    expect(offerCard).not.toMatch(/favoriteBtn|heart-outline/);
  });

  it('SpotDetailScreen Nearby Vendors & Discover Moments buttons navigate properly', () => {
    const spot = readSrc('screens/SpotDetailScreen.tsx');
    expect(spot).toMatch(/initialMapTab:\s*'vendors'/);
    expect(spot).toMatch(/selectedVendorId:\s*vendor\.id/);
    expect(spot).toMatch(/_navigation\.navigate\('PlaceReels'/);
    expect(spot).toMatch(/_navigation\.navigate\('ReelDetail'/);
  });

  it('CreatorStudioProfileScreen wires Change photo and Delete photo actions', () => {
    const studio = readSrc('screens/CreatorStudioProfileScreen.tsx');
    expect(studio).toMatch(/style=\{styles\.changePhotoBtn\}[\s\S]*?onPress=\{pickAvatar\}/);
    expect(studio).toMatch(/style=\{styles\.deletePhotoBtn\}[\s\S]*?onPress=\{removeAvatar\}/);
  });

  it('CreateVendorReelScreen wires info, Preview Moment, and View on Map buttons', () => {
    const vendorReel = readSrc('screens/CreateVendorReelScreen.tsx');
    expect(vendorReel).toMatch(/style=\{styles\.infoBtn\}[\s\S]*?onPress=\{\(\)\s*=>/);
    expect(vendorReel).toContain("Alert.alert('Select Media First'");
    expect(vendorReel).toMatch(/initialMapTab:\s*'vendors'/);
  });

  it('WalletScreen wires Filter transactions and View Terms & Conditions', () => {
    const wallet = readSrc('screens/WalletScreen.tsx');
    expect(wallet).toMatch(/style=\{styles\.filterBtn\}[\s\S]*?onPress=\{/);
    expect(wallet).toMatch(/navigation\.navigate\("LegalDocument"/);
  });

  it('CollaborationsDashboardScreen, SelectPlacesForTripScreen, and PlaceReelsScreen buttons are wired', () => {
    const collab = readSrc('screens/CollaborationsDashboardScreen.tsx');
    expect(collab).toMatch(/style=\{styles\.filterBtn\}[\s\S]*?onPress=\{/);

    const selectPlaces = readSrc('screens/SelectPlacesForTripScreen.tsx');
    expect(selectPlaces).toMatch(/style=\{styles\.filterBtn\}[\s\S]*?onPress=\{\(\)\s*=>\s*setShowMoreCategories/);

    const placeReels = readSrc('screens/PlaceReelsScreen.tsx');
    expect(placeReels).toMatch(/style=\{styles\.cardMenuBtn\}[\s\S]*?onPress=\{/);
  });

  it('HomeScreen heroSection paddingBottom exceeds categoriesWrapper negative marginTop so searchBar never overlaps categoriesCard', () => {
    const home = readSrc('screens/HomeScreen.tsx');
    const padMatch = home.match(/heroSection:\s*\{[^}]*paddingBottom:\s*(\d+)/);
    const catMarginMatch = home.match(/categoriesWrapper:\s*\{[^}]*marginTop:\s*(-?\d+)/);
    expect(padMatch).not.toBeNull();
    expect(catMarginMatch).not.toBeNull();
    const heroPaddingBottom = Number(padMatch![1]);
    const categoriesMarginTop = Number(catMarginMatch![1]);
    expect(heroPaddingBottom + categoriesMarginTop).toBeGreaterThanOrEqual(12);
  });

  it('TripItineraryView uses ReliableImage, local hero fallback, PalSafar gold accents, and wires stop interactions', () => {
    const view = readSrc('components/trip/TripItineraryView.tsx');
    expect(view).toMatch(/<ReliableImage/);
    expect(view).toMatch(/trip-screen-cover\.png/);
    expect(view).toMatch(/goldText:\s*'#B7791F'/);
    expect(view).toMatch(/onStopPress\s*\?\s*onStopPress\(stop\)\s*:\s*onStopMenu\?\.\(stop\)/);
    expect(view).toMatch(/onRegenerateDay\(/);
    expect(view).toMatch(/onViewInsights/);
  });

  it('records offer views on VendorOfferDetailScreen load and clicks across offer entry points', () => {
    const detail = readSrc('screens/VendorOfferDetailScreen.tsx');
    expect(detail).toMatch(/vendorsApi\.recordOfferView\(detail\.id\)/);
    expect(detail).toMatch(/vendorsApi\.recordOfferClick\(/);

    const home = readSrc('screens/HomeScreen.tsx');
    expect(home).toMatch(/vendorsApi\.recordOfferClick\(offerId\)/);

    const offers = readSrc('screens/VendorOffersScreen.tsx');
    expect(offers).toMatch(/vendorsApi\.recordOfferClick\(offerId\)/);

    const rootNav = readSrc('navigation/RootNavigator.tsx');
    expect(rootNav).toMatch(/vendorsApi\.recordOfferClick\(offerId\)/);

    const map = readSrc('screens/MapScreen.tsx');
    expect(map).toMatch(/vendorsApi\.recordOfferClick\(offerId\)/);
  });
});
