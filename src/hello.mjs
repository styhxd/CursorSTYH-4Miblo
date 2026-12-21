import { MibloStatus } from '@miblo/status';

const miblo = new MibloStatus();
const info = await miblo.hello();
console.log(JSON.stringify(info));
