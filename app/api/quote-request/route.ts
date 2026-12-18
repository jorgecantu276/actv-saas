import { privacyPublicClient, publicCaptureAllowed } from '@/lib/server-privacy-policy';

export async function POST(request:Request) {
  if(request.headers.get('sec-fetch-site')==='cross-site' || !request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({success:false},{status:415});
  }
  if(!await publicCaptureAllowed())return Response.json({success:false,code:'privacy_unavailable'},{status:503});
  if(Number(request.headers.get('content-length') ?? 0)>12000)return Response.json({success:false},{status:413});
  const db=privacyPublicClient();
  if(!db)return Response.json({success:false},{status:503});
  try {
    const raw=await request.text();
    if(raw.length>12000)return Response.json({success:false},{status:413});
    const payload=JSON.parse(raw);
    if(!payload || typeof payload!=='object' || Array.isArray(payload))return Response.json({success:false},{status:422});
    const {p_id,p_name,p_company,p_email,p_phone,p_event_name,p_event_date,p_attendees,p_details}=payload;
    const {data,error}=await db.rpc('actv_submit_quote_request',{
      p_id,p_name,p_company,p_email,p_phone,p_event_name,p_event_date,p_attendees,p_details,
    }).abortSignal(AbortSignal.timeout(8000));
    if(error?.code==='54000')return Response.json({success:false,code:'54000'},{status:429});
    if(error?.code==='22023')return Response.json({success:false},{status:422});
    if(error || data!==true)return Response.json({success:false},{status:503});
    return Response.json({success:true});
  } catch {
    return Response.json({success:false},{status:503});
  }
}
