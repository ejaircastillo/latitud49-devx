import { Badge } from "../components/Badges";
import {
  Card,
  CardHeader,
  DataList,
  Digest,
  PageHeader,
  formatDateLong,
} from "../components/Page";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";

export function DocumentsPage() {
  const document = fixture.documentRequirement;
  const reviewer = fixture.actors.documentReviewer;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Documentos"
        title="Un requisito, una revisión humana explícita"
        description="La constancia de retiro es sintética. El digest identifica la evidencia; no prueba autenticidad, validez jurídica ni certificación."
        actions={<Badge tone="green" icon="check">Aprobado</Badge>}
      />

      <div className="two-column">
        <Card>
          <CardHeader
            title={document.kind}
            meta={<span className="mono">{document.requirementId}</span>}
            action={<Badge tone="green">Aprobado</Badge>}
          />
          <DataList
            items={[
              {
                label: "Estado",
                value: <Badge tone="green">approved</Badge>,
                hint: "Habilita el adelanto y el despacho.",
              },
              {
                label: "Evidencia",
                value: (
                  <span className="digest-line">
                    <Digest value={document.evidenceDigest ?? ""} />
                  </span>
                ),
                hint: "Digest de evidencia sintética, no un PDF real.",
              },
              {
                label: "Responsable",
                value: reviewer.displayName,
                hint: "Aprobación humana, no automática.",
              },
              {
                label: "Revisado",
                value: document.reviewedAt
                  ? formatDateLong(document.reviewedAt)
                  : "Pendiente",
              },
            ]}
          />
          <div className="notice-row compact-notice">
            <div className="notice-icon notice-icon-amber">
              <Icon name="alert" size={17} />
            </div>
            <p>
              La huella de la evidencia y la revisión son distintas de la validez
              jurídica o de la autenticidad del emisor. La app no publica documentos
              ni datos personales.
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader title="Historial de revisión" />
          <ol className="review-history">
            {document.history.map((entry) => (
              <li key={`${entry.status}-${entry.at}`} className={`review-item review-${entry.status}`}>
                <span className="review-dot" aria-hidden="true" />
                <div>
                  <div className="review-heading">
                    <strong>{labelForStatus(entry.status)}</strong>
                    <span className="muted">{formatDateLong(entry.at)}</span>
                  </div>
                  <p>{entry.note}</p>
                  {entry.evidenceDigest ? (
                    <span className="digest-line">
                      <Digest value={entry.evidenceDigest} />
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}

function labelForStatus(status: string) {
  const labels: Record<string, string> = {
    missing: "Faltante",
    under_review: "En revisión",
    approved: "Aprobado",
    rejected: "Rechazado",
  };
  return labels[status] ?? status;
}
