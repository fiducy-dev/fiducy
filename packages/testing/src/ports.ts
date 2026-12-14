export function reserveLocalPort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 404 }) });
  const { port } = server;
  server.stop(true);
  if (port === undefined) throw new Error('The operating system handed out no port to listen on');
  return port;
}
