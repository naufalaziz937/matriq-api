const {v2:cloudinary}=require('cloudinary');
module.exports=async function uploadQuestionImage(req,res){
  if(!req.file)return res.status(400).json({success:false,message:'Pilih gambar JPG, PNG, atau WEBP maksimal 5 MB.'});
  try{const result=await new Promise((resolve,reject)=>{const stream=cloudinary.uploader.upload_stream({folder:`matriq/questions/${req.user.user_id}`,resource_type:'image',allowed_formats:['jpg','jpeg','png','webp'],transformation:[{quality:'auto',fetch_format:'auto'}]},(error,data)=>error?reject(error):resolve(data));stream.end(req.file.buffer);});return res.status(201).json({success:true,data:{url:result.secure_url,public_id:result.public_id}});}
  catch(error){console.error('QUESTION IMAGE UPLOAD:',error);return res.status(500).json({success:false,message:'Gagal mengunggah gambar soal.'});}
};
