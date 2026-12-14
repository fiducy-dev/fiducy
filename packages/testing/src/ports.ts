const LOWEST_UNBLOCKED_PORT = 10100;
const PORTS_BELOW_THE_EPHEMERAL_RANGE = 22000;
const PORT_ATTEMPTS = 50;

function canListenOnPort(port: number): boolean {
  try {
    const server = Bun.serve({ port, fetch: () => new Response(null, { status: 404 }) });
    server.stop(true);
    return true;
  } catch {
    return false;
  }
}

export function reserveLocalPort(): number {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const port =
      LOWEST_UNBLOCKED_PORT + Math.floor(Math.random() * PORTS_BELOW_THE_EPHEMERAL_RANGE);
    if (canListenOnPort(port)) return port;
  }
  throw new Error(`No free port in ${PORT_ATTEMPTS} tries above ${LOWEST_UNBLOCKED_PORT}`);
}
