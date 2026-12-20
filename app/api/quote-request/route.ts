import { publicCaptureAllowed } from '@/shared/auth/server-privacy-policy';
import { publicAdmission, publicIntakeClient } from '@/shared/auth/server-public-admission';
import { BodyTooLarge, boundedJson } from '@/shared/http/bounded-json';

export async function POST(request:Request) {
  if(request.headers.get('sec-fetch-site')==='cross-site' || !request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({success:false},{status:415});
  }
  if(!await publicCaptureAllowed())return Response.json({success:false,code:'privacy_unavailable'},{status:503});
  if(Number(request.headers.get('content-length') ?? 0)>12000)return Response.json({success:false},{status:413});
  const db=publicIntakeClient();
  if(!db)return Response.json({success:false},{status:503});
  try {
    const payload = await boundedJson(request, 12000) as Record<string, unknown> | null;
    if(!payload || typeof payload!=='object' || Array.isArray(payload))return Response.json({success:false},{status:422});
    const admission = await publicAdmission(request, payload.challengeToken, 'quote');
    if (admission) return admission;
    const {p_id,p_name,p_company,p_email,p_phone,p_event_name,p_event_date,p_attendees,p_details}=payload;
    const {data,error}=await db.rpc('actv_submit_quote_request',{
      p_id,p_name,p_company,p_email,p_phone,p_event_name,p_event_date,p_attendees,p_details,
    }).abortSignal(AbortSignal.timeout(8000));
    if(error?.code==='54000')return Response.json({success:false,code:'54000'},{status:429});
    if(error?.code==='22023')return Response.json({success:false},{status:422});
    if(error || data!==true)return Response.json({success:false},{status:503});
    return Response.json({success:true});
  } catch (error) {
    return Response.json({success:false},{status:error instanceof BodyTooLarge ? 413 : 503});
  }
}
