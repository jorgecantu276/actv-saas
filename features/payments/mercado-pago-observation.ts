/** Describe provider evidence without treating a capture flag alone as settlement. */
export function mercadoPagoCaptureDescription(observation: {
  status: string | null; statusDetail: string | null; captured: boolean | null;
}) {
  const finalCapture = (observation.status === 'approved' && observation.statusDetail === 'accredited') ||
    observation.status === 'refunded' || observation.status === 'charged_back';
  if (observation.captured === null) return 'Captura por verificar';
  if (observation.captured !== finalCapture) return 'Estado e indicador de captura requieren conciliación';
  return observation.captured ? 'Captura informada por Mercado Pago' : 'El proveedor informa que no hay captura';
}
