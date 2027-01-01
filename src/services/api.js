// src/services/api.js
import axios from 'axios';

const getBaseURL = () => {
  if (import.meta.env.DEV) {
    return '/api';
  } else {
    return '/pshare/api';
  }
};

const api = axios.create({
  baseURL: getBaseURL(),
  headers: {
    'Content-Type': 'application/json',
  },
});

// Enable credentials for httpOnly cookie
api.defaults.withCredentials = true;

// Builds "?a=1&b=2", skipping null/undefined/'' values. Uses
// encodeURIComponent (not URLSearchParams, which encodes spaces as '+')
// so URLs stay byte-identical to the hand-built ones this replaced.
export const qs = (params) => {
  const parts = Object.entries(params)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const jukeboxEventsUrl = (deviceId) => `${getBaseURL()}/jukebox/devices/${deviceId}/events`;

const entityImages = (kind) => ({
  list: (id) => api.get(`/admin/${kind}/${id}/images`),
  add: (id, image_url, image_name, set_primary = false) =>
    api.post(`/admin/${kind}/${id}/images`, { image_url, image_name, set_primary }),
  setPrimary: (id, imgId) => api.patch(`/admin/${kind}/${id}/images/${imgId}/primary`),
  remove: (id, imgId) => api.delete(`/admin/${kind}/${id}/images/${imgId}`),
});

const notes = (kind) => ({
  add: (id, content) => api.post(`/${kind}/${id}/notes`, { content }),
  remove: (id, noteId) => api.delete(`/${kind}/${id}/notes/${noteId}`),
});

const images = {
  album: { ...entityImages('album'), fetchCoverArt: (id, source) => api.post(`/admin/album/${id}/fetch-cover-art`, { source }) },
  artist: entityImages('artist'),
};
const noteApis = { album: notes('album'), collection: notes('collection'), track: notes('track') };

export const apiService = {
  entityImages: images,
  notes: noteApis,

  // Auth
  signup: (username, password, email = null) => api.post('/auth/signup', { username, password, email }),
  login: (username, password) => api.post('/auth/login', { username, password }),
  jukeboxLogin: (username, password, deviceName) => api.post('/auth/jukebox-login', { username, password, deviceName }),
  logout: () => api.post('/auth/logout'),
  getMe: () => api.get('/auth/me'),
  getGoogleStartUrl: (returnTo = null, intent = null) => {
    const params = new URLSearchParams();
    if (returnTo) params.set('return_to', returnTo);
    if (intent) params.set('intent', intent);
    const qs = params.toString();
    return `${getBaseURL()}/auth/google/start${qs ? `?${qs}` : ''}`;
  },
  disconnectGoogle: () => api.delete('/auth/google/disconnect'),
  getRecallStartUrl: (returnTo = null) => {
    const params = new URLSearchParams();
    if (returnTo) params.set('return_to', returnTo);
    const qs = params.toString();
    return `${getBaseURL()}/auth/recall/connect${qs ? `?${qs}` : ''}`;
  },
  disconnectRecall: () => api.delete('/auth/recall/connect'),
  getSpotifyStatus: () => api.get('/auth/spotify/status'),
  getSpotifyToken: () => api.get('/auth/spotify/token'),
  disconnectSpotify: (target, deviceId) => api.delete('/auth/spotify/connection', { params: { target, deviceId } }),
  spotifyConnectUrl: (target, deviceId) => `${getBaseURL()}/auth/spotify/start${qs({ target, deviceId })}`,
  setPassword: (password) => api.put('/auth/set-password', { password }),
  changePassword: (currentPassword, newPassword) => api.put('/auth/change-password', { currentPassword, newPassword }),
  forgotPassword: (username) => api.post('/auth/forgot-password', { username }),
  validateResetToken: (token) => api.get(`/auth/reset-password/validate${qs({ token })}`),
  resetPassword: (token, newPassword) => api.post('/auth/reset-password', { token, newPassword }),

  // Artists
  getRandomArtists: (size = 60, profileId = null) => api.get(`/artists/random${qs({ size, profileId })}`),
  // Returns { artist, summary, albums }. `{ summary: false }` skips the Wikipedia lookup for callers (the jukebox) that never show it.
  getArtist: (id, { summary = true } = {}) => api.get(`/artist/${id}${qs({ summary: summary ? null : 0 })}`),
  // Returns { summary }. No page-load deadline: the Artist page's retry when getArtist came back without one.
  getArtistSummary: (id) => api.get(`/artist/${id}/summary`),

  // Albums
  // Returns { artist, album, tracks, summary }. `{ summary: false }` skips the Wikipedia lookup, as for getArtist.
  getAlbum: (id, { summary = true } = {}) => api.get(`/album/${id}${qs({ summary: summary ? null : 0 })}`),
  // Returns { summary }. No page-load deadline: the Album page's retry when getAlbum came back without one.
  getAlbumSummary: (id) => api.get(`/album/${id}/summary`),
  getRandomAlbums: (size = 30, profileId = null) => api.get(`/albums/random${qs({ size, profileId })}`),
  // Recently added albums, newest approved track first (the Recent page).
  getNewestAlbums: (size = 60, offset = 0, profileId = null) => api.get(`/albums/newest${qs({ size, offset, profileId })}`),
  // Recently played albums, latest play first (the Recent page, jukebox, Big Buttons).
  getRecentAlbums: (size = 20, profileId = null, offset = null) => api.get(`/albums/recent${qs({ size, profileId, offset })}`),
  getRecentCollections: (size = 20) => api.get(`/collections/recent${qs({ size })}`),
  getRecentPlaylists: (size = 20) => api.get(`/playlists/recent${qs({ size })}`),
  getAdjacentAlbums: (id, collectionId = null) => api.get(`/album/${id}/adjacent${qs({ collection_id: collectionId })}`), // Returns { prev, next }

  // Photos (jukebox photo-frame screensaver)
  getRandomPhotos: (size = 10) => api.get(`/photos/random${qs({ size })}`),
  getFactoidsForTrack: (trackId) => api.get(`/factoids${qs({ track_id: trackId })}`),
  getRandomFactoids: () => api.get('/factoids/random'),
  adminListFactoids: (kind, targetId) => api.get(`/admin/factoids${qs({ kind, target_id: targetId })}`),
  adminListAllFactoids: (page = 1, limit = 25, kind = '', q = '') => api.get(`/admin/factoids/all${qs({ page, limit, kind, q })}`),
  adminUpdateFactoid: (id, text) => api.patch(`/admin/factoids/${id}`, { text }),
  adminDeleteFactoid: (id) => api.delete(`/admin/factoids/${id}`),
  adminClearFactoidGeneration: (kind, targetId) => api.delete(`/admin/factoids/generations/${kind}/${targetId}`),

  // Tracks
  getTrack: (id) => api.get(`/track/${id}`), // Returns { track }

  // Recall notes
  getRecallConnectUrl: () => `${getBaseURL()}/auth/recall/connect`,
  addAlbumNote: noteApis.album.add,
  deleteAlbumNote: noteApis.album.remove,
  addCollectionNote: noteApis.collection.add,
  deleteCollectionNote: noteApis.collection.remove,
  addTrackNote: noteApis.track.add,
  deleteTrackNote: noteApis.track.remove,
  getTrackNotes: (trackId) => api.get(`/track/${trackId}/notes`),
  getRecallItemUrl: (itemId) => `https://patf.com/recall/items/${itemId}`,

  // Tags
  getTags: () => api.get('/tags'),
  getAlbumTags: (id) => api.get(`/tags/album/${id}`),
  getArtistTags: (id) => api.get(`/tags/artist/${id}`),
  getTagContent: (tagName) => api.get(`/tags/${encodeURIComponent(tagName)}/content`),
  addTagToAlbum: (id, name) => api.post(`/tags/album/${id}`, { name }),
  removeTagFromAlbum: (id, tagName) => api.delete(`/tags/album/${id}/${encodeURIComponent(tagName)}`),
  addTagToArtist: (id, name) => api.post(`/tags/artist/${id}`, { name }),
  removeTagFromArtist: (id, tagName) => api.delete(`/tags/artist/${id}/${encodeURIComponent(tagName)}`),
  getPlaylistTags: (id) => api.get(`/tags/playlist/${id}`),
  addTagToPlaylist: (id, name) => api.post(`/tags/playlist/${id}`, { name }),
  removeTagFromPlaylist: (id, tagName) => api.delete(`/tags/playlist/${id}/${encodeURIComponent(tagName)}`),
  getCollectionTags: (id) => api.get(`/tags/collection/${id}`),
  addTagToCollection: (id, name) => api.post(`/tags/collection/${id}`, { name }),
  removeTagFromCollection: (id, tagName) => api.delete(`/tags/collection/${id}/${encodeURIComponent(tagName)}`),
  setDefaultProfile: (profileId) => api.put('/auth/default-profile', { profile_id: profileId }),

  // Profiles
  getProfiles: () => api.get('/profiles'),
  createProfile: (name, tagIds) => api.post('/admin/profiles', { name, tag_ids: tagIds }),
  updateProfile: (id, name, tagIds) => api.put(`/admin/profiles/${id}`, { name, tag_ids: tagIds }),
  deleteProfile: (id) => api.delete(`/admin/profiles/${id}`),

  // Search
  search: (query, offset, profileId = null) => api.get(`/search${qs({ q: query, offset: offset || undefined, profileId })}`),
  // Big Buttons letter-range song search: `taps` holds the characters each tap covers.
  searchKeypad: (taps, profileId = null) => api.get(`/search/keypad${qs({ taps: taps.join(','), profileId })}`),
  searchSpotify: (query) => api.get(`/search/spotify${qs({ q: query })}`), // Returns { configured, tracks, albums, artists }
  getSpotifyAlbumTracks: (id) => api.get(`/spotify/albums/${id}/tracks`), // Returns { configured, album, tracks }
  getSpotifyAlbumDetails: (id) => api.get(`/spotify/albums/${id}/tracks${qs({ details: 1 })}`), // #72: + { summary, localArtistId } for the album page
  getSpotifyAlbumFill: (albumId) => api.get(`/spotify/library-albums/${albumId}/fill`), // #72: { configured, spotifyAlbum, tracks: [{ position, ... }], libraryPositions }
  getSpotifyArtistAlbums: (localArtistId) => api.get(`/spotify/artists/${localArtistId}/albums`), // #72: { configured, spotifyArtist, albums } (unowned only)
  getSpotifyCatalogArtistAlbums: (spotifyId, { details = false } = {}) => api.get(`/spotify/catalog/artists/${spotifyId}/albums${qs({ details: details ? 1 : undefined })}`), // #72: { configured, spotifyArtist, albums } (all, owned ones with localId)
  logSpotifyPlay: (play) => api.post('/spotify/plays', play), // #72: the Spotify counterpart of log(id)
  getRecentSpotifyAlbums: (size = 20) => api.get(`/spotify/plays/recent-albums${qs({ size })}`), // #72: [{ id, name, imageUrl, artistName, last_played }]

  // Jukebox phone enqueue (see docs/superpowers/specs/2026-09-25-jukebox-server-queue-design.md)
  jukeboxSearch: (token, query) => api.get(`/jukebox/${token}/search${qs({ q: query })}`),
  submitToJukebox: (token, trackIds, name) => api.post(`/jukebox/${token}/queue`, { trackIds, name: name || undefined }),
  // #72: guest Spotify adds/browsing (only while the kiosk can play Spotify)
  submitMixedToJukebox: (token, items, name) => api.post(`/jukebox/${token}/queue`, { items, name: name || undefined }), // #72: ordered [{ trackId } | { spotifyTrack }]
  submitSpotifyToJukebox: (token, spotifyTracks, name) => api.post(`/jukebox/${token}/queue`, { spotifyTracks, name: name || undefined }),
  guestSpotifySearch: (token, query) => api.get(`/jukebox/${token}/spotify/search${qs({ q: query })}`), // { available, tracks, albums, artists }
  guestSpotifyAlbum: (token, id) => api.get(`/jukebox/${token}/spotify/album/${id}`), // { album, tracks }
  guestSpotifyArtist: (token, id) => api.get(`/jukebox/${token}/spotify/artist/${id}`), // { artist, albums } (owned ones with localId)
  // Guest browse (read-only) - see docs/superpowers/specs/2026-09-29-jukebox-guest-browse-design.md
  guestHome: (token, mode) => api.get(`/jukebox/${token}/home${qs({ mode })}`),
  guestArtist: (token, id) => api.get(`/jukebox/${token}/artist/${id}`),
  guestAlbum: (token, id) => api.get(`/jukebox/${token}/album/${id}`),
  guestPlaylist: (token, id) => api.get(`/jukebox/${token}/playlist/${id}`),
  guestCollection: (token, id) => api.get(`/jukebox/${token}/collection/${id}`),
  guestPlaylists: (token) => api.get(`/jukebox/${token}/playlists`),
  guestCollections: (token) => api.get(`/jukebox/${token}/collections`),
  guestTrackIds: (token, kind, id) => api.get(`/jukebox/${token}/${kind}/${id}/track-ids`),
  guestRandomTracks: (token, kind, id) => api.post(`/jukebox/${token}/${kind}/${id}/random-tracks`),
  // Remote control: a logged-in user drives the kiosk. command is 'toggle' | 'next' | 'prev',
  // or 'jump' | 'remove' with params { index, trackId } naming a queue row.
  sendJukeboxCommand: (token, command, params = {}) => api.post(`/jukebox/${token}/command`, { command, ...params }),
  // Phone queue: the kiosk publishes its queue, phones read it.
  publishJukeboxState: (deviceId, snapshot) => api.post(`/jukebox/devices/${deviceId}/state`, snapshot),
  getJukeboxQueue: (token) => api.get(`/jukebox/${token}/queue`),
  getJukeboxPendingQueue: (deviceId) => api.get(`/jukebox/devices/${deviceId}/queue/pending`),
  markJukeboxDelivered: (deviceId, submissionId) => api.post(`/jukebox/devices/${deviceId}/queue/${submissionId}/delivered`),
  rotateJukeboxToken: (deviceId) => api.post(`/jukebox/devices/${deviceId}/rotate-token`),

  // Wake the music NAS before anything is played (fire-and-forget; see useNasWarmup)
  warmMusicStore: () => api.post('/stream/warm'),

  // log
  log: (id, playlistId = null, collectionId = null) => api.get(`/log/${id}${qs({ playlist: playlistId, collection: collectionId })}`),
  getLogs: (page = 1, limit = 25, source = 'all') => api.get(`/log/admin${qs({ page, limit, source })}`), // source: all | library | spotify (#72)

  // Admin
  createArtist: (name) => api.post('/admin/artist', { name }),
  createAlbum: (title, artist_id) => api.post('/admin/album', { title, artist_id }),
  searchAdminArtists: (q) => api.get(`/admin/artists/search${qs({ q })}`),
  searchAdminAlbums: (q) => api.get(`/admin/albums/search${qs({ q })}`),
  getAdminTags: () => api.get('/admin/tags'),
  deleteAdminTag: (id) => api.delete(`/admin/tags/${id}`),
  searchMusicbrainzArtist: (q) => api.get(`/admin/musicbrainz/search-artist${qs({ q })}`),
  searchMusicbrainzRelease: (q) => api.get(`/admin/musicbrainz/search-release${qs({ q })}`),
  updateArtist: (id, data) => api.put(`/admin/artist/${id}`, data),
  deleteArtist: (id) => api.delete(`/admin/artist/${id}`),
  updateAlbum: (id, data) => api.put(`/admin/album/${id}`, data),
  deleteAlbum: (id) => api.delete(`/admin/album/${id}`),
  compareAlbums: (idA, idB) => api.get(`/admin/album/${idA}/compare/${idB}`),
  updateTrack: (id, data) => api.put(`/admin/track/${id}`, data),
  deleteTrack: (id) => api.delete(`/admin/track/${id}`),
  makeTrackSingle: (id) => api.post(`/admin/track/${id}/make-single`),
  searchMusicbrainzRecording: (q, artist) => api.get(`/admin/musicbrainz/search-recording${qs({ q, artist })}`),
  getTrackAdminDetail: (id) => api.get(`/admin/track/${id}`),
  addTrackCollaborator: (trackId, artistId, role) => api.post(`/admin/track/${trackId}/collaborators`, { artist_id: artistId, role }),
  removeTrackCollaborator: (trackId, collaboratorId) => api.delete(`/admin/track/${trackId}/collaborators/${collaboratorId}`),
  updateTrackPopularity: (trackId, manual) => api.put(`/admin/track/${trackId}/popularity`, { manual }),
  updateTrackRecordingMbid: (trackId, musicbrainzRecordingId) => api.put(`/admin/track/${trackId}/recording-mbid`, { musicbrainz_recording_id: musicbrainzRecordingId }),
  getTrackMusicbrainzPreview: (trackId) => api.get(`/admin/track/${trackId}/musicbrainz-preview`),
  getAdminTracks: ({ q, missingTitle, missingArtist, various, hasMbid, page = 1, limit = 50 } = {}) => api.get(`/admin/tracks${qs({
    q: q?.trim() || undefined,
    missingTitle: missingTitle ? 'true' : undefined,
    missingArtist: missingArtist ? 'true' : undefined,
    various: various ? 'true' : undefined,
    hasMbid: hasMbid === 'true' || hasMbid === 'false' ? hasMbid : undefined,
    page,
    limit,
  })}`),
  previewTracksMusicbrainz: (trackIds) => api.post('/admin/tracks/musicbrainz-preview', { trackIds }),
  applyTracksMusicbrainz: (items) => api.post('/admin/tracks/musicbrainz-apply', { items }),
  bulkSetTracks: (trackIds, change) => api.post('/admin/tracks/bulk-update', { trackIds, ...change }),
  moveAlbumToArtist: (id, target_artist_id) => api.post(`/admin/album/${id}/move-to-artist`, { target_artist_id }),
  mergeAlbum: (id, destination_album_id, track_offset) => api.post(`/admin/album/${id}/merge`, { destination_album_id, track_offset }),
  getReprocessPreview: (albumId) => api.get(`/admin/album/${albumId}/reprocess-preview`),
  applyReprocess: (albumId, data) => api.post(`/admin/album/${albumId}/reprocess-apply`, data),
  dismissDuplicate: (kind, entity_a_id, entity_b_id) => api.post('/admin/duplicates/dismiss', { kind, entity_a_id, entity_b_id }),
  getDuplicateAlbums: (page = 1, limit = 25) => api.get(`/admin/duplicates/albums${qs({ page, limit })}`),
  getDuplicateTracks: (page = 1, limit = 25) => api.get(`/admin/duplicates/tracks${qs({ page, limit })}`),
  resolveDuplicateAlbum: (targetId, loserId, trackOffset = 0) => api.post(`/admin/duplicates/albums/${targetId}/resolve`, { loser_id: loserId, track_offset: trackOffset }),
  removeOtherDuplicateTracks: (keepId, trackIds) => api.post(`/admin/duplicates/tracks/${keepId}/remove-others`, { track_ids: trackIds }),
  setCanonicalTrackFile: (keepId, trackIds) => api.post(`/admin/duplicates/tracks/${keepId}/canonical-file`, { track_ids: trackIds }),
  getExternalLinks: (type, id) => api.get(`/external-links/${type}/${id}`),
  addExternalLink: (type, id, input, hint = {}) => api.post(`/admin/external-links/${type}/${id}`, { input, ...hint }),
  searchDiscogs: (entity, id, q) => api.get('/admin/discogs/search', { params: { entity, id, ...(q ? { q } : {}) } }),
  fetchDiscogsCover: (albumId, linkId) => api.post(`/admin/album/${albumId}/discogs-cover`, { link_id: linkId }),
  deleteExternalLink: (linkId) => api.delete(`/admin/external-links/${linkId}`),
  getAlbumSecondaryArtists: (id) => api.get(`/admin/album/${id}/artists`),
  addArtistToAlbum: (albumId, artistId, role) => api.post(`/admin/album/${albumId}/artists`, { artist_id: artistId, role }),
  removeArtistFromAlbum: (albumId, artistId) => api.delete(`/admin/album/${albumId}/artists/${artistId}`),
  getArtistSecondaryAlbums: (id) => api.get(`/admin/artist/${id}/albums`),
  addAlbumToArtist: (artistId, albumId, role) => api.post(`/admin/artist/${artistId}/albums`, { album_id: albumId, role }),
  removeAlbumFromArtist: (artistId, albumId) => api.delete(`/admin/artist/${artistId}/albums/${albumId}`),
  getRelatedArtists: (id) => api.get(`/admin/artist/${id}/related`),
  getArtistMbTags: (id) => api.get(`/admin/artist/${id}/mb-tags`),
  getAlbumMbTags: (id) => api.get(`/admin/album/${id}/mb-tags`),
  getAlbumGenres: (id) => api.get(`/admin/album/${id}/genres`),
  hideArtistRelation: (artistId, relatedId, hidden) => api.patch(`/admin/artist/${artistId}/related/${relatedId}/hide`, { hidden }),
  forceShowArtistRelation: (artistId, relatedId, force_show) => api.patch(`/admin/artist/${artistId}/related/${relatedId}/force-show`, { force_show }),
  previewArtistStubs: (id) => api.get(`/admin/artist/${id}/merge-stubs`),
  mergeArtists: (id, loser_ids) => api.post(`/admin/artist/${id}/merge`, { loser_ids }),
  addRelatedArtist: (artistId, relatedArtistId, kind = 'related') => api.post(`/admin/artist/${artistId}/related`, { related_artist_id: relatedArtistId, kind }),
  removeRelatedArtist: (artistId, relatedArtistId, kind) => api.delete(`/admin/artist/${artistId}/related/${relatedArtistId}`, { params: { kind } }),
  setArtistAliasOf: (artistId, aliasOfArtistId) => api.put(`/admin/artist/${artistId}/alias-of`, { alias_of_artist_id: aliasOfArtistId }),
  getErrors: (page = 1, limit = 25, source = null) => api.get(`/admin/errors${qs({ page, limit, source })}`),
  dismissError: (id) => api.delete(`/admin/errors/${id}`),
  clearErrors: () => api.delete('/admin/errors'),
  getSignups: (page = 1, limit = 25) => api.get(`/admin/signups${qs({ page, limit })}`),
  getSignupUnseenCount: () => api.get('/admin/signups/unseen-count'),
  markSignupsSeen: () => api.post('/admin/signups/seen'),
  getAdminPhotos: () => api.get('/admin/photos'),
  uploadPhoto: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/admin/photos', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  deletePhoto: (id) => api.delete(`/admin/photos/${id}`),

  // Upload
  uploadTracks: (formData) => api.post('/admin/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  getUploadStatus: () => api.get('/admin/upload/status'),
  getRecentUploads: (limit = 50) => api.get(`/admin/upload/recent${qs({ limit })}`),
  retryUpload: (id) => api.post(`/admin/upload/${id}/retry`),
  dismissUpload: (id) => api.delete(`/admin/upload/${id}`),
  clearFailedUploads: () => api.delete('/admin/upload/failed'),

  // Playlists
  getPlaylists: (profileId = null) => api.get(`/playlists${qs({ profileId })}`),
  getPlaylist: (id) => api.get(`/playlist/${id}`),
  createPlaylist: (name, trackIds) => api.post('/playlists', { name, track_ids: trackIds }),
  generatePlaylist: (prompt, size) => api.post('/playlists/generate', { prompt, size }),
  suggestPlaylistName: (trackIds) => api.post('/playlists/suggest-name', { track_ids: trackIds }),
  addTrackToPlaylist: (playlistId, trackId) => api.post(`/playlist/${playlistId}/tracks`, { track_id: trackId }),
  removeTrackFromPlaylist: (playlistId, trackId) => api.delete(`/playlist/${playlistId}/tracks/${trackId}`),
  reorderPlaylistTracks: (playlistId, track_orders) => api.patch(`/playlist/${playlistId}/tracks/reorder`, { track_orders }),
  updatePlaylist: (id, data) => api.put(`/playlist/${id}`, data),
  downloadPlaylistImage: (id, image_url, image_name) => api.post(`/admin/playlist/${id}/image`, { image_url, image_name }),

  // Collections
  getCollections: (profileId = null, { includeLargeAlbums = false } = {}) =>
    api.get(`/collections${qs({ profileId, includeLargeAlbums: includeLargeAlbums ? 1 : null })}`),
  getCollection: (id) => api.get(`/collection/${id}`),
  createCollection: (name) => api.post('/collections', { name }),
  updateCollection: (id, data) => api.put(`/collection/${id}`, data),
  deleteCollection: (id) => api.delete(`/collection/${id}`),
  addAlbumToCollection: (collectionId, albumId) => api.post(`/collection/${collectionId}/albums`, { album_id: albumId }),
  addStubToCollection: (collectionId, title, artist_name) =>
    api.post(`/collection/${collectionId}/stubs`, { title, artist_name }),
  removeAlbumFromCollection: (collectionId, albumId) => api.delete(`/collection/${collectionId}/albums/${albumId}`),
  removeStubFromCollection: (collectionId, stubId) =>
    api.delete(`/collection/${collectionId}/stubs/${stubId}`),
  reorderCollectionAlbums: (collectionId, album_orders, stub_orders = []) =>
    api.patch(`/collection/${collectionId}/albums/reorder`, { album_orders, stub_orders }),
  resolveStub: (collectionId, stubId, albumId) =>
    api.post(`/collection/${collectionId}/stubs/${stubId}/resolve`, { album_id: albumId }),
  downloadCollectionImage: (id, image_url, image_name) => api.post(`/admin/collection/${id}/image`, { image_url, image_name }),

  // Shuffle scope — dispatches to the right entity's random-tracks endpoint. Used by
  // useQueueActions' play() (Artist/Collection), playerStore's enterScopeShuffle, and
  // usePlayerEngine's top-up and queue-exhaustion effects.
  getRandomScopeTracks: (type, id, { limit = 25, excludeTrackIds = [] } = {}) => {
    const path = type === 'artist' ? `/artist/${id}/tracks/random` : `/collection/${id}/tracks/random`;
    return api.post(path, { limit, excludeTrackIds });
  },

  getTopArtistTracks: (id) => api.get(`/artist/${id}/tracks/top`),

  // Favorites
  getFavorites: (kind = null) => api.get(`/favorites${qs({ kind })}`),
  addFavorite: (kind, target_id) => api.post('/favorites', { kind, target_id }),
  removeFavorite: (kind, target_id) => api.delete('/favorites', { data: { kind, target_id } }),

  // Image management
  getAlbumImages: images.album.list,
  addAlbumImage: images.album.add,
  setAlbumImagePrimary: images.album.setPrimary,
  deleteAlbumImage: images.album.remove,

  getArtistImages: images.artist.list,
  addArtistImage: images.artist.add,
  setArtistImagePrimary: images.artist.setPrimary,
  deleteArtistImage: images.artist.remove,

  // Image URL helpers
  getImageUrl: (imagePath, context = 'base') => {
    if (!imagePath) return null;

    const baseUrl = import.meta.env.DEV ? '/images' : 'https://patf.net/images';

    switch (context) {
      case 'artist_search':
        return `${baseUrl}/artists/sm/${imagePath}`;
      case 'artist_page':
        return `${baseUrl}/artists/${imagePath}`;
      case 'album_small':
        return `${baseUrl}/albums/sm/${imagePath}`;
      case 'album_page':
        return `${baseUrl}/albums/${imagePath}`;
      case 'photo_page':
        return `${baseUrl}/photos/${imagePath}`;
      case 'photo_small':
        return `${baseUrl}/photos/sm/${imagePath}`;
      case 'base':
      default:
        return `${baseUrl}/${imagePath}`;
    }
  }
};

export default api;
