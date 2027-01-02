// Modrinth API client: search modpacks and list their versions.
// Docs: https://docs.modrinth.com/api/
const { getJson } = require('./http');

const API = 'https://api.modrinth.com/v2';

/**
 * Search modpacks that can run on a server (server_side required or optional).
 */
async function searchModpacks(query = '', { limit = 20, offset = 0 } = {}) {
  const facets = JSON.stringify([
    ['project_type:modpack'],
    ['server_side:required', 'server_side:optional'],
  ]);
  const params = new URLSearchParams({
    query,
    facets,
    limit: String(limit),
    offset: String(offset),
    index: query ? 'relevance' : 'downloads',
  });
  const data = await getJson(`${API}/search?${params}`);
  return {
    total: data.total_hits,
    hits: data.hits.map((h) => ({
      id: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description,
      author: h.author,
      iconUrl: h.icon_url || null,
      downloads: h.downloads,
      gameVersions: h.versions || [],
      loaders: (h.categories || []).filter((c) =>
        ['fabric', 'forge', 'neoforge', 'quilt'].includes(c)
      ),
    })),
  };
}

/** Search server plugins, optionally narrowed to Paper and the server version. */
async function searchPlugins(query = '', { limit = 20, offset = 0, gameVersion } = {}) {
  // Not narrowed by "environment": many server plugins never filled that in.
  const facets = [['all_project_types:plugin'], ['categories:paper']];
  if (gameVersion) facets.push([`versions:${gameVersion}`]);
  const params = new URLSearchParams({ query, facets: JSON.stringify(facets), limit: String(limit), offset: String(offset), index: query ? 'relevance' : 'downloads' });
  const data = await getJson(`${API}/search?${params}`);
  return {
    total: data.total_hits,
    hits: data.hits.map((h) => ({ id: h.project_id, slug: h.slug, title: h.title, description: h.description, author: h.author, iconUrl: h.icon_url || null, downloads: h.downloads })),
  };
}

async function getPluginVersion(projectId, gameVersion) {
  const params = new URLSearchParams({ loaders: JSON.stringify(['paper']) });
  if (gameVersion) params.set('game_versions', JSON.stringify([gameVersion]));
  const versions = await getJson(`${API}/project/${encodeURIComponent(projectId)}/version?${params}`);
  const version = versions.find((v) => v.version_type === 'release') || versions[0];
  if (!version) return null;
  const file = version.files.find((f) => f.primary) || version.files[0];
  if (!file) return null;
  return {
    id: version.id, name: version.name, versionNumber: version.version_number,
    file: { url: file.url, filename: file.filename, hashes: file.hashes },
    requiredProjects: (version.dependencies || []).filter((item) => item.dependency_type === 'required' && item.project_id).map((item) => item.project_id),
  };
}

async function getProject(idOrSlug) {
  const p = await getJson(`${API}/project/${encodeURIComponent(idOrSlug)}`);
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    description: p.description,
    iconUrl: p.icon_url || null,
  };
}

/** List a modpack's versions, newest first, each with its .mrpack file. */
async function getModpackVersions(projectId) {
  const versions = await getJson(`${API}/project/${encodeURIComponent(projectId)}/version`);
  return markRecommended(versions
    .map((v) => {
      const file =
        v.files.find((f) => f.primary && f.filename.endsWith('.mrpack')) ||
        v.files.find((f) => f.filename.endsWith('.mrpack'));
      if (!file) return null;
      return {
        id: v.id,
        name: v.name,
        versionNumber: v.version_number,
        gameVersions: v.game_versions,
        loaders: v.loaders,
        datePublished: v.date_published,
        type: v.version_type,
        file: {
          url: file.url,
          filename: file.filename,
          size: file.size,
          hashes: file.hashes,
        },
      };
    })
    .filter(Boolean));
}

const HALF_A_YEAR = 183 * 24 * 3600 * 1000;

/** The newest finished version, unless the pack has only made test versions for half a year since. */
function markRecommended(versions) {
  const finished = versions.find((v) => v.type === 'release');
  const pick = finished && Date.parse(versions[0].datePublished) - Date.parse(finished.datePublished) < HALF_A_YEAR ? finished : versions[0];
  return versions.map((v) => ({ ...v, recommended: v === pick }));
}

/**
 * Many packs list client-only mods without marking them, and those crash a
 * dedicated server. Look each file up by hash and return the set of sha1
 * hashes whose Modrinth project says it does not run on servers.
 */
async function findClientOnlyFiles(sha1Hashes) {
  const clientOnly = new Set();
  if (!sha1Hashes.length) return clientOnly;
  const { request } = require('./http');
  const res = await request(`${API}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes: sha1Hashes, algorithm: 'sha1' }),
  });
  const versionsByHash = await res.json();
  const projectIds = [...new Set(Object.values(versionsByHash).map((v) => v.project_id))];
  const serverSide = new Map();
  // Keep URLs short: fetch projects in batches.
  for (let i = 0; i < projectIds.length; i += 100) {
    const ids = JSON.stringify(projectIds.slice(i, i + 100));
    const projects = await getJson(`${API}/projects?ids=${encodeURIComponent(ids)}`);
    for (const p of projects) serverSide.set(p.id, p.server_side);
  }
  for (const [hash, version] of Object.entries(versionsByHash)) {
    if (serverSide.get(version.project_id) === 'unsupported') clientOnly.add(hash.toLowerCase());
  }
  return clientOnly;
}

/** Newest version of a mod that works with this loader and Minecraft version, or null. */
async function getCompatibleVersion(idOrSlug, loader, minecraft) {
  const params = new URLSearchParams({ loaders: JSON.stringify([loader].flat()), game_versions: JSON.stringify([minecraft]) });
  const versions = await getJson(`${API}/project/${encodeURIComponent(idOrSlug)}/version?${params}`);
  const v = versions.find((x) => x.version_type === 'release') || versions[0];
  if (!v) return null;
  const file = v.files.find((f) => f.primary) || v.files[0];
  return {
    projectId: v.project_id,
    versionNumber: v.version_number,
    file: { url: file.url, filename: file.filename, hashes: file.hashes, size: file.size },
    requiredProjects: (v.dependencies || []).filter((d) => d.dependency_type === 'required' && d.project_id).map((d) => d.project_id),
  };
}

/** What Modrinth knows about jars, by their sha1: Map of sha1 -> { projectId, file }. */
async function versionsForHashes(sha1Hashes) {
  const out = new Map();
  if (!sha1Hashes.length) return out;
  const { request } = require('./http');
  const res = await request(`${API}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes: sha1Hashes, algorithm: 'sha1' }),
  });
  for (const [sha1, v] of Object.entries(await res.json())) {
    const file = v.files.find((f) => f.hashes.sha1 === sha1);
    if (file) out.set(sha1, { projectId: v.project_id, file: { url: file.url, filename: file.filename, hashes: file.hashes, size: file.size } });
  }
  return out;
}

/** Modrinth project ids of the given jar hashes (sha1), for jars Modrinth knows. */
async function projectIdsForHashes(sha1Hashes) {
  return new Set([...(await versionsForHashes(sha1Hashes)).values()].map((v) => v.projectId));
}

const EXTRA_TYPE = { mod: 'mod', pack: 'resourcepack', shader: 'shader' };

/** Search mods, resource packs or shaders that only the player's own game needs. */
async function searchExtras(kind, query, { minecraft, loader, limit = 20 } = {}) {
  const facets = [[`project_type:${EXTRA_TYPE[kind]}`]];
  if (minecraft) facets.push([`versions:${minecraft}`]);
  if (kind === 'mod') facets.push([`categories:${loader || 'fabric'}`], ['client_side:required', 'client_side:optional'], ['server_side:unsupported', 'server_side:optional']);
  const data = await getJson(`${API}/search?${new URLSearchParams({ query, facets: JSON.stringify(facets), limit: String(limit), index: query ? 'relevance' : 'downloads' })}`);
  return data.hits.map((h) => ({ kind, slug: h.slug, title: h.title, description: h.description, iconUrl: h.icon_url || null, downloads: h.downloads }));
}

/** Several projects at once, by id or slug. */
async function getProjects(ids) {
  const projects = await getJson(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`);
  return projects.map((p) => ({ id: p.id, slug: p.slug, title: p.title, iconUrl: p.icon_url || null, downloads: p.downloads, gameVersions: p.game_versions || [], loaders: p.loaders || [], clientSide: p.client_side, serverSide: p.server_side }));
}

module.exports = { searchModpacks, getProjects, searchPlugins, getPluginVersion, getProject, getModpackVersions, markRecommended, findClientOnlyFiles, getCompatibleVersion, projectIdsForHashes, versionsForHashes, searchExtras };
