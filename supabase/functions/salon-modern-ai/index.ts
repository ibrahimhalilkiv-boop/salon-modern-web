Deno.serve(() => new Response(JSON.stringify({ error: 'Bu özellik kaldırıldı.' }), { status: 410, headers: { 'content-type': 'application/json; charset=utf-8' } }));
