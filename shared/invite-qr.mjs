import QRCode from './vendor/QRCode/index.js';
import QRErrorCorrectLevel from './vendor/QRCode/QRErrorCorrectLevel.js';
export default function make(text){const q=new QRCode(-1,QRErrorCorrectLevel.M);q.addData(text);q.make();return q.modules;}
