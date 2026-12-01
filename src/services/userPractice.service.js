const { Op, QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { Question, PracticeSession, PracticeAnswer, StudyProgress } = require('../models');
const SUBTESTS = require('../config/subtests');
const LEVELS = [
  { level:1,key:'fundamental',name:'Fundamental' }, { level:2,key:'intermediate',name:'Intermediate' },
  { level:3,key:'advanced',name:'Advanced' }, { level:4,key:'mastery',name:'Mastery' },
];
const error=(message,status=400)=>Object.assign(new Error(message),{status});
const positiveId=value=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):null;
const percent=(correct,total)=>total?Math.round(1000*correct/total)/10:0;
const labelLevel=n=>LEVELS.find(x=>x.level===Number(n))?.name||'Level';
const jsonValue=value=>value?.toJSON?value.toJSON():value;

async function overview(userId){
  const [stats,subtests,recent]=await Promise.all([
    sequelize.query(`SELECT COALESCE(SUM(correct_count+wrong_count+unanswered_count),0)::int questions,
      COALESCE(SUM(correct_count),0)::int correct,
      (SELECT COUNT(DISTINCT practiced.category_id)::int
        FROM practice_sessions category_sessions
        CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(category_sessions.category_ids,'[]'::jsonb)) AS practiced(category_id)
        WHERE category_sessions.user_id=:userId AND category_sessions.status='completed') categories,
      COALESCE(MAX(difficulty_level),0)::int highest FROM practice_sessions WHERE user_id=:userId AND status='completed'`,{replacements:{userId},type:QueryTypes.SELECT}),
    sequelize.query(`SELECT q.subtest::text code,COUNT(*)::int total FROM questions q WHERE q.status='active' AND q.question_type='multiple_choice' GROUP BY q.subtest`,{type:QueryTypes.SELECT}),
    PracticeSession.findAll({where:{user_id:userId,status:'completed'},order:[['completed_at','DESC']],limit:8}),
  ]);
  const item=stats[0];
  return {summary:{questions_attempted:Number(item.questions),accuracy:percent(Number(item.correct),Number(item.questions)),categories_practiced:Number(item.categories),highest_level:Number(item.highest)},subtests:SUBTESTS.map(s=>({...s,available_questions:Number(subtests.find(x=>x.code===s.code)?.total||0)})),levels:LEVELS,recent_sessions:recent.map(s=>({session_id:s.session_id,subtest:s.subtest,level:s.difficulty_level,level_name:labelLevel(s.difficulty_level),question_count:s.question_count,correct_count:s.correct_count,wrong_count:s.wrong_count,unanswered_count:s.unanswered_count,accuracy:Number(s.accuracy),duration_seconds:s.duration_seconds,completed_at:s.completed_at}))};
}
async function categories(_userId,code){
  if(!SUBTESTS.some(x=>x.code===code))throw error('Subtes tidak valid.');
  return sequelize.query(`SELECT c.id,c.subtest,c.name,COUNT(q.id)::int available_questions
    FROM content_categories c LEFT JOIN questions q ON q.category_id=c.id AND q.status='active' AND q.question_type='multiple_choice'
    WHERE c.subtest=:code AND c.archived_at IS NULL GROUP BY c.id ORDER BY c.name`,{replacements:{code},type:QueryTypes.SELECT});
}
async function counts(userId,subtest,categoryIds,levels){
  if(!SUBTESTS.some(x=>x.code===subtest)||!categoryIds.length||!levels.length||levels.some(l=>!Number.isInteger(l)||l<1||l>4))throw error('Filter ketersediaan tidak valid.');
  const valid=await sequelize.query('SELECT COUNT(*)::int total FROM content_categories WHERE id IN (:categoryIds) AND subtest=:subtest AND archived_at IS NULL',{replacements:{categoryIds,subtest},type:QueryTypes.SELECT});
  if(Number(valid[0].total)!==new Set(categoryIds).size)throw error('Kategori tidak sesuai dengan subtes.');
  const where={subtest,status:'active',question_type:'multiple_choice',difficulty_level:{[Op.in]:levels},category_id:{[Op.in]:categoryIds}};
  const rows=await Question.findAll({where,attributes:['difficulty_level',[sequelize.fn('COUNT',sequelize.col('id')),'total']],group:['difficulty_level'],raw:true});
  const total=rows.reduce((sum,row)=>sum+Number(row.total),0);
  const history=await sequelize.query(`SELECT COUNT(DISTINCT pa.question_id)::int attempted FROM practice_answers pa JOIN practice_sessions ps ON ps.session_id=pa.session_id WHERE ps.user_id=:userId AND pa.answered_at IS NOT NULL`,{replacements:{userId},type:QueryTypes.SELECT});
  return {available_questions:total,levels:rows.map(r=>({level:Number(r.difficulty_level),available_questions:Number(r.total)})),attempted_questions:Number(history[0].attempted)};
}
async function ownSession(userId,sessionId,transaction){const session=await PracticeSession.findOne({where:{session_id:positiveId(sessionId),user_id:userId},...(transaction?{transaction,lock:transaction.LOCK.UPDATE}:{})});if(!session)throw error('Sesi latihan tidak ditemukan.',404);return session;}
function snapshotById(session){return new Map((session.question_snapshot||[]).map(q=>[Number(q.id),q]));}
async function sessionView(userId,sessionId){
  const session=await ownSession(userId,sessionId);
  if(session.status==='in_progress'&&new Date(session.deadline_at)<=new Date())await complete(userId,sessionId,true);
  const fresh=await ownSession(userId,sessionId),answers=await PracticeAnswer.findAll({where:{session_id:fresh.session_id}}),byAnswer=new Map(answers.map(a=>[Number(a.question_id),a])),byQuestion=snapshotById(fresh);
  return {session_id:fresh.session_id,subtest:fresh.subtest,category_ids:fresh.category_ids||[],category_names:fresh.category_names||[],difficulty_levels:fresh.difficulty_levels||[fresh.difficulty_level],difficulty_level:fresh.difficulty_level,question_count:fresh.question_count,status:fresh.status,started_at:fresh.started_at,deadline_at:fresh.deadline_at,server_time:new Date().toISOString(),questions:(fresh.question_ids||[]).map(id=>{const q=byQuestion.get(Number(id)),a=byAnswer.get(Number(id));return q?{question_id:Number(id),question:q.question,question_image_url:q.question_image_url||null,options:q.options,answered:Boolean(a?.answered_at),selected_answer:a?.selected_answer||null}:null}).filter(Boolean)};
}
async function start(userId,input){
  const subtest=String(input?.subtest||'').trim().toUpperCase(),levels=[...new Set((Array.isArray(input?.difficulty_levels)?input.difficulty_levels:[input?.difficulty_level]).map(Number))],categoryIds=[...new Set((Array.isArray(input?.category_ids)?input.category_ids:[input?.category_id]).map(positiveId).filter(Boolean))],count=Number(input?.question_count),duration=Number(input?.duration_minutes);
  if(!SUBTESTS.some(x=>x.code===subtest)||!levels.length||levels.some(l=>!Number.isInteger(l)||l<1||l>4)||!categoryIds.length||categoryIds.length>100||!Number.isInteger(count)||count<1||count>100||!Number.isInteger(duration)||duration<1||duration>240)throw error('Konfigurasi latihan tidak valid.');
  const cats=await sequelize.query('SELECT id,name FROM content_categories WHERE id IN (:categoryIds) AND subtest=:subtest AND archived_at IS NULL',{replacements:{categoryIds,subtest},type:QueryTypes.SELECT});
  if(cats.length!==categoryIds.length)throw error('Satu atau lebih kategori tidak tersedia pada subtes yang dipilih.');
  const where={subtest,status:'active',question_type:'multiple_choice',difficulty_level:{[Op.in]:levels},category_id:{[Op.in]:categoryIds}};
  const available=await Question.count({where});
  if(available<count)throw error(`Soal aktif yang cocok hanya ${available}; jumlah yang diminta ${count}.`);
  const questions=await Question.findAll({where,attributes:['id','question','question_type','subtest','category','category_id','difficulty_level','options','correct_answer','explanation','question_image_url','explanation_image_url'],order:sequelize.random(),limit:count,raw:true});
  if(questions.length!==count)throw error('Jumlah soal berubah. Silakan muat ulang konfigurasi.',409);
  const now=new Date(),deadline=new Date(now.getTime()+duration*60000),snapshot=questions.map(q=>({...q,id:Number(q.id),difficulty_level:Number(q.difficulty_level)}));
  const session=await sequelize.transaction(async transaction=>{const created=await PracticeSession.create({user_id:userId,subtest,difficulty_level:Math.max(...levels),difficulty_levels:levels,category_ids:categoryIds,category_names:cats.map(c=>c.name),question_ids:snapshot.map(q=>q.id),question_snapshot:snapshot,question_count:count,duration_limit_seconds:duration*60,deadline_at:deadline,unanswered_count:count,status:'in_progress',started_at:now},{transaction});await PracticeAnswer.bulkCreate(snapshot.map(q=>({session_id:created.session_id,question_id:q.id})),{transaction});return created;});
  return sessionView(userId,session.session_id);
}
async function submitAnswer(userId,sessionId,input){
  const qid=positiveId(input?.question_id),selected=String(input?.selected_answer||'').toUpperCase();if(!qid||!['A','B','C','D','E'].includes(selected))throw error('Jawaban tidak valid.');
  const response=await sequelize.transaction(async transaction=>{const session=await ownSession(userId,sessionId,transaction);if(session.status!=='in_progress')throw error('Sesi sudah selesai.');if(new Date(session.deadline_at)<=new Date()){await finalize(session,userId,transaction);return {expired:true};}if(!(session.question_ids||[]).includes(qid))throw error('Soal tidak ada dalam sesi.',404);const answer=await PracticeAnswer.findOne({where:{session_id:session.session_id,question_id:qid},transaction,lock:transaction.LOCK.UPDATE});if(!answer)throw error('Jawaban tidak ditemukan.',404);const question=snapshotById(session).get(qid);if(!question)throw error('Snapshot soal tidak ditemukan.',404);const correct=selected===question.correct_answer;await answer.update({selected_answer:selected,is_correct:correct,answered_at:new Date()}, {transaction});return {question_id:qid,selected_answer:selected,saved:true};});
  if(response.expired)throw error('Waktu latihan habis. Sesi telah dikumpulkan.',409);return response;
}
async function finalize(session,userId,transaction){
  const answers=await PracticeAnswer.findAll({where:{session_id:session.session_id},transaction,lock:transaction.LOCK.UPDATE});const correct=answers.filter(a=>a.is_correct===true).length,wrong=answers.filter(a=>a.answered_at&&a.is_correct===false).length,unanswered=session.question_count-correct-wrong,now=new Date(),duration=Math.min(session.duration_limit_seconds,Math.max(0,Math.round((now-new Date(session.started_at))/1000)));
  await session.update({status:'completed',correct_count:correct,wrong_count:wrong,unanswered_count:unanswered,accuracy:percent(correct,session.question_count),duration_seconds:duration,completed_at:now},{transaction});
  await StudyProgress.create({user_id:userId,soal_dikerjakan:session.question_count,soal_benar:correct,soal_salah:wrong+unanswered,akurasi:percent(correct,session.question_count),waktu_belajar:Math.ceil(duration/60)},{transaction});
  return session;
}
async function complete(userId,sessionId,automatic=false,existingTransaction=null){
  const work=async transaction=>{const session=await ownSession(userId,sessionId,transaction);if(session.status==='completed')return session;if(session.status!=='in_progress')throw error('Sesi tidak dapat diselesaikan.');if(!automatic&&new Date(session.deadline_at)<=new Date())automatic=true;return finalize(session,userId,transaction);};
  if(existingTransaction)return work(existingTransaction);await sequelize.transaction(work);return result(userId,sessionId);
}
async function result(userId,sessionId){
  const session=await ownSession(userId,sessionId);if(session.status==='in_progress'&&new Date(session.deadline_at)<=new Date())await complete(userId,sessionId,true);const fresh=await ownSession(userId,sessionId);if(fresh.status!=='completed')throw error('Hasil tersedia setelah sesi selesai.',409);
  const answers=await PracticeAnswer.findAll({where:{session_id:fresh.session_id}}),byAnswer=new Map(answers.map(a=>[Number(a.question_id),a])),byQuestion=snapshotById(fresh);
  return {session_id:fresh.session_id,status:fresh.status,subtest:fresh.subtest,category_ids:fresh.category_ids||[],category_names:fresh.category_names||[],difficulty_levels:fresh.difficulty_levels||[fresh.difficulty_level],question_count:fresh.question_count,correct_count:fresh.correct_count,wrong_count:fresh.wrong_count,unanswered_count:fresh.unanswered_count,accuracy:Number(fresh.accuracy),duration_seconds:fresh.duration_seconds,started_at:fresh.started_at,completed_at:fresh.completed_at,review:(fresh.question_ids||[]).map((id,index)=>{const q=byQuestion.get(Number(id)),a=byAnswer.get(Number(id));return q?{question_id:Number(id),question_number:index+1,question:q.question,question_image_url:q.question_image_url||null,options:q.options,selected_answer:a?.selected_answer||null,is_correct:a?.is_correct??null,correct_answer:q.correct_answer,explanation:q.explanation,explanation_image_url:q.explanation_image_url||null}:null}).filter(Boolean)};
}
module.exports={overview,categories,counts,start,sessionView,submitAnswer,complete,result,error,LEVELS};
