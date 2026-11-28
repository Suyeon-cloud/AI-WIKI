import { createOaPdfHandler } from '../server/oa-pdf.mjs';
export default { fetch: createOaPdfHandler(process.env) };
