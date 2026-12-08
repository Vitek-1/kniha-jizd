function allowedOrigin(origin, env) {
    return origin === env.ALLOWED_ORIGIN || /^http:\/\/localhost(?::\d+)?$/.test(origin || '');
}

function corsHeaders(origin, env) {
    const headers = {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store',
        'Vary': 'Origin'
    };

    if (allowedOrigin(origin, env)) {
        headers['Access-Control-Allow-Origin'] = origin;
    }

    return headers;
}

function jsonResponse(body, status, origin, env) {
    const headers = corsHeaders(origin, env);
    headers['Content-Type'] = 'application/json; charset=utf-8';
    return new Response(JSON.stringify(body), { status, headers });
}

function validRides(value) {
    return Array.isArray(value) &&
        value.length <= 10000 &&
        value.every(ride =>
            ride &&
            Number.isFinite(ride.id) &&
            Number.isFinite(ride.km) &&
            ride.km > 0 &&
            Number.isFinite(ride.timestamp)
        );
}

function safeEqual(left, right) {
    const encoder = new TextEncoder();
    const a = encoder.encode(left);
    const b = encoder.encode(right);
    let difference = a.length ^ b.length;
    const length = Math.max(a.length, b.length);

    for (let index = 0; index < length; index++) {
        difference |= (a[index] || 0) ^ (b[index] || 0);
    }

    return difference === 0;
}

function githubFileUrl(env) {
    const path = env.GITHUB_FILE_PATH.split('/').map(encodeURIComponent).join('/');
    return `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/${path}?ref=${encodeURIComponent(env.GITHUB_BRANCH)}`;
}

function githubHeaders(env) {
    return {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
        'User-Agent': 'kniha-jizd-sync',
        'X-GitHub-Api-Version': '2022-11-28'
    };
}

async function readGitHubFile(env) {
    const response = await fetch(githubFileUrl(env), { headers: githubHeaders(env) });
    if (response.status === 404) return null;
    if (!response.ok) {
        console.error('GitHub file read failed:', response.status);
        throw new Error('GitHub file read failed');
    }

    const file = await response.json();
    const binary = atob(file.content.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const rides = JSON.parse(new TextDecoder().decode(bytes));

    if (!validRides(rides)) {
        throw new Error('GitHub file contains invalid ride data');
    }

    return { rides, sha: file.sha };
}

function encodeBase64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';

    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }

    return btoa(binary);
}

function requestSha(value) {
    return value === null || (typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value));
}

async function handleRequest(request, env) {
    const origin = request.headers.get('Origin');
    if (!allowedOrigin(origin, env)) {
        return jsonResponse({ error: 'Origin not allowed' }, 403, origin, env);
    }

    if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (request.method === 'GET') {
        const latest = await readGitHubFile(env);
        return jsonResponse(latest || { rides: [], sha: null }, 200, origin, env);
    }

    if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405, origin, env);
    }

    const authorization = request.headers.get('Authorization') || '';
    const suppliedPassword = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!env.WRITE_PASSWORD || !safeEqual(suppliedPassword, env.WRITE_PASSWORD)) {
        return jsonResponse({ error: 'Invalid write password' }, 401, origin, env);
    }

    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 1000000) {
        return jsonResponse({ error: 'Request is too large' }, 413, origin, env);
    }

    let payload;
    try {
        payload = await request.json();
    } catch (error) {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, origin, env);
    }

    if (!payload || !validRides(payload.rides) || !requestSha(payload.sha)) {
        return jsonResponse({ error: 'Invalid ride data or file revision' }, 400, origin, env);
    }
    if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 1000000) {
        return jsonResponse({ error: 'Request is too large' }, 413, origin, env);
    }

    const current = await readGitHubFile(env);
    if ((current ? current.sha : null) !== payload.sha) {
        return jsonResponse({
            error: 'The file changed since it was loaded',
            rides: current ? current.rides : [],
            sha: current ? current.sha : null
        }, 409, origin, env);
    }

    const path = env.GITHUB_FILE_PATH.split('/').map(encodeURIComponent).join('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/${path}`;
    const update = {
        message: 'Update trip data',
        content: encodeBase64(`${JSON.stringify(payload.rides, null, 2)}\n`),
        branch: env.GITHUB_BRANCH
    };
    if (current) update.sha = current.sha;

    const updateHeaders = githubHeaders(env);
    updateHeaders['Content-Type'] = 'application/json';
    const response = await fetch(url, {
        method: 'PUT',
        headers: updateHeaders,
        body: JSON.stringify(update)
    });

    if (response.status === 409 || response.status === 422) {
        const latest = await readGitHubFile(env);
        return jsonResponse({
            error: 'The file changed during the update',
            rides: latest ? latest.rides : [],
            sha: latest ? latest.sha : null
        }, 409, origin, env);
    }
    if (!response.ok) {
        console.error('GitHub file update failed:', response.status);
        throw new Error('GitHub file update failed');
    }

    const result = await response.json();
    return jsonResponse({ rides: payload.rides, sha: result.content.sha }, 200, origin, env);
}

export default {
    async fetch(request, env) {
        try {
            return await handleRequest(request, env);
        } catch (error) {
            console.error('Ride sync request failed:', error);
            return jsonResponse({ error: 'Online synchronization failed' }, 502, request.headers.get('Origin'), env);
        }
    }
};
