import { createQuireServer } from './server.js'
const server = createQuireServer()
const port = Number(process.env.QUIRE_PORT || process.env.PORT || 8787)
server.http.listen(port, process.env.QUIRE_HOST || '0.0.0.0', () => console.info('Quire listening on port ' + port))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void server.close() })
