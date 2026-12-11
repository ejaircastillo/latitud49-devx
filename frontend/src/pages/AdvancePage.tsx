import { Card, PageHeader } from "../components/Page";
import { PaymentPanel } from "../components/PaymentPanel";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";
import { useScenario } from "../state/ScenarioContext";

export function AdvancePage() {
  const { scenario } = useScenario();

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Adelanto"
        title="30 tADA antes de la ruta"
        description="El adelanto se autoriza después de la aprobación documental. En este entorno es un pago mock; no se presenta como Preprod."
      />
      <div className="two-column">
        <PaymentPanel
          payment={scenario.payments.advance}
          title="Adelanto del flete"
          description="Parte del flete total de 100 tADA. La autorización humana queda separada de la confirmación de la transacción."
          evidenceDigest={scenario.document.evidenceDigest}
        />
        <Card>
          <div className="principle-icon">
            <Icon name="wallet" size={22} />
          </div>
          <h2>Qué se muestra y qué no</h2>
          <p className="card-lead">
            El fixture muestra un adelanto mock confirmado. La interfaz separa
            `mock` de Preprod y no usa el hash de envío como prueba de liquidación.
          </p>
          <ul className="plain-list">
            <li>El importe se fija antes de firmar.</li>
            <li>La wallet firma en el navegador; no hay claves en el bundle.</li>
            <li>En Preprod real, el adaptador debe devolver red y confirmación observadas.</li>
          </ul>
          <div className="mono-note">
            Flete total: {fixture.payments.advance.amountTAda} +{" "}
            {fixture.payments.settlement.amountTAda} tADA
          </div>
        </Card>
      </div>
    </div>
  );
}
