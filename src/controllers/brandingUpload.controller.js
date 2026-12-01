const { randomUUID } = require('node:crypto');
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');

const png = Buffer.from([137,80,78,71,13,10,26,10]);
const upload = multer({ storage:multer.memoryStorage(), limits:{ fileSize:2*1024*1024, files:1, parts:2 } }).single('image');

function isIco(bytes) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 65536) return false;
  const count = bytes.readUInt16LE(4);
  if (!count || count > 16 || bytes.length < 6 + 16 * count) return false;
  for (let i=0;i<count;i++) {
    const entry = 6 + i * 16;
    const size = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (offset < 6 + 16 * count || size < 40 || offset + size > bytes.length) return false;
    const image = bytes.subarray(offset,offset + size);
    const width = bytes[entry] || 256;
    const height = bytes[entry+1] || 256;
    if (image.subarray(0,8).equals(png)) {
      if (image.readUInt32BE(8) !== 13 || image.toString('ascii',12,16) !== 'IHDR' ||
        image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height) return false;
    } else if (image.readUInt32LE(0) !== 40 || image.readInt32LE(4) !== width || image.readInt32LE(8) !== height * 2 ||
      image.readUInt16LE(12) !== 1 || ![1,4,8,16,24,32].includes(image.readUInt16LE(14)) || image.readUInt32LE(16) !== 0) return false;
  }
  return true;
}

function logoFormat(bytes) {
  if (bytes.length < 16) return '';
  if (bytes.subarray(0,8).equals(png)) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') return 'webp';
  return '';
}

function handler(req,res) {
  upload(req,res,async error => {
    const bad = message => res.status(400).json({success:false,message});
    if (error || !req.file) return bad('Pilih satu gambar dengan ukuran maksimal 2 MB.');
    const kind = req.params.kind;
    const { buffer, originalname, mimetype } = req.file;
    const ico = kind === 'favicon';
    const format = logoFormat(buffer);
    if (ico ? !/\.ico$/i.test(originalname) || !['image/x-icon','image/vnd.microsoft.icon','application/octet-stream'].includes(mimetype) || !isIco(buffer) :
      kind !== 'logo' || !format || mimetype !== (format === 'jpg' ? 'image/jpeg' : 'image/' + format)) {
      return bad(ico ? 'Pilih file ICO yang valid.' : 'Pilih logo PNG, JPEG, atau WebP yang valid.');
    }
    try {
      const result = await new Promise((resolve,reject) => {
        cloudinary.uploader.upload_stream({
          folder:'matriq/branding',
          public_id:randomUUID() + (ico ? '.ico' : ''),
          resource_type:ico ? 'raw' : 'image',
          ...(ico ? {} : {format:'png',transformation:[{width:1024,height:1024,crop:'limit'}]}),
        }, (failure,data) => failure ? reject(failure) : resolve(data)).end(buffer);
      });
      return res.status(201).json({success:true,data:{url:result.secure_url}});
    } catch (failure) {
      console.error('BRANDING UPLOAD:',failure.message);
      return res.status(502).json({success:false,message:'Penyimpanan gambar tidak dapat diakses.'});
    }
  });
}
module.exports = { handler, isIco, logoFormat };
