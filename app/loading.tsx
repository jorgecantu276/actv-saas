import { ActvMasthead } from './_pagos/actv-masthead';

export default function Loading() {
  return (
    <div data-actv-december data-actv-motion className="actv-route-pending">
      <ActvMasthead pending />
      <div className="actv-route-progress" aria-hidden="true" />
      <main className="actv-route-content">
        <p role="status">Cargando página…</p>
        <div className="actv-route-preview" aria-hidden="true">
          <div />
          <div />
        </div>
      </main>
    </div>
  );
}
