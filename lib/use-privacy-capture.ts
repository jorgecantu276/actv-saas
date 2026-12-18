'use client';

import { useEffect, useState } from 'react';

export async function publicCaptureAllowed(signal?:AbortSignal):Promise<boolean> {
  try {
    const response=await fetch('/api/privacy-status',{cache:'no-store',signal});
    return response.ok && (await response.json()).allowed===true;
  } catch { return false; }
}

export function usePrivacyCapture() {
  const [allowed,setAllowed]=useState<boolean|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void publicCaptureAllowed(controller.signal).then(value=>{
      if(!controller.signal.aborted)setAllowed(value);
    });
    return ()=>controller.abort();
  },[]);
  return allowed;
}
