'use server';

// Offline-build template for the legacy app's app/actions/usuarios.ts only.
// An approved interim release must disable these service-role entry points
// while the reviewed staff roster and browser profile mutations are frozen.
function frozen() {
  return { success: false, error: 'La administración de accesos está temporalmente suspendida. Contacta al administrador de ACTV.' };
}

export async function crearAccesoUsuario(input: unknown) {
  void input;
  return frozen();
}

export async function actualizarContrasenaUsuario(uid: string, nuevaContrasena: string) {
  void uid;
  void nuevaContrasena;
  return frozen();
}
