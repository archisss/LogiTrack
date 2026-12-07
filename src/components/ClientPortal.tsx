import React, { useState, useMemo } from 'react';
import {
  Building2,
  CheckCircle,
  Clock,
  ShieldCheck,
  Search,
  ExternalLink,
  FileCheck,
  FileText,
  Image as ImageIcon,
  Truck,
  AlertCircle,
  X,
} from 'lucide-react';
import type { Order, Client, Provider, ManifestDocument, ProviderAuthorizationDoc } from '../types.ts';
import { calculateSla } from '../domain/rules.ts';
import { StatusBadge, SlaBadge } from './StatusBadge.tsx';
import { apiFetch } from '../utils/api.ts';

interface ClientPortalProps {
  orders: Order[];
  clients: Client[];
  providers: Provider[];
  activeClientId: string;
  onSelectClient: (clientId: string) => void;
  onSelectOrder?: (order: Order) => void;
  isAdminPreview?: boolean;
}

interface ProviderAuthModalState {
  id: string;
  nombre: string;
  rfc?: string;
}

interface CachedProviderAuths {
  loading: boolean;
  error?: string;
  rfc?: string;
  docs: ProviderAuthorizationDoc[];
}

export const ClientPortal: React.FC<ClientPortalProps> = ({
  orders,
  clients,
  providers,
  activeClientId,
  onSelectClient,
  isAdminPreview = false,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('TODOS');
  const [clientNotice, setClientNotice] = useState<string | null>(null);

  // Lazy-loaded provider authorizations cache & popup modal state
  const [authModalProvider, setAuthModalProvider] = useState<ProviderAuthModalState | null>(null);
  const [authDocsCache, setAuthDocsCache] = useState<Record<string, CachedProviderAuths>>({});

  const activeClient = clients.find((c) => c.id === activeClientId) || clients[0];

  // Client only sees their own orders
  const clientOrders = useMemo(() => {
    return orders.filter((o) => o.clienteId === activeClient?.id);
  }, [orders, activeClient?.id]);

  // Filtered orders
  const filteredOrders = useMemo(() => {
    return clientOrders.filter((o) => {
      const matchesSearch =
        (o.numeroPedido && o.numeroPedido.toLowerCase().includes(searchTerm.toLowerCase())) ||
        o.folio.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (o.proveedorNombre && o.proveedorNombre.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (o.numeroRecepcion && o.numeroRecepcion.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (o.numeroFacturacion && o.numeroFacturacion.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchesStatus = statusFilter === 'TODOS' || o.estado === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [clientOrders, searchTerm, statusFilter]);

  const openDocumentInNewTab = (fileDataUrl: string, fileName: string, mimeHint?: string) => {
    try {
      const parts = fileDataUrl.split(',');
      const mime =
        parts[0].match(/:(.*?);/)?.[1] ||
        mimeHint ||
        (fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
      const binaryStr = atob(parts[1]);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      const link = document.createElement('a');
      link.href = fileDataUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleOpenManifest = (manifest: ManifestDocument) => {
    setClientNotice(null);
    if (manifest.fileDataUrl && !manifest.fileDataUrl.includes('[mock-secure-doc')) {
      openDocumentInNewTab(manifest.fileDataUrl, manifest.fileName);
      return;
    }
    setClientNotice(
      `El manifiesto "${manifest.fileName}" aún no cuenta con un archivo PDF o imagen adjunto para abrir en una nueva pestaña.`
    );
  };

  const handleOpenProviderAuthModal = async (
    providerId: string,
    providerNombre: string,
    providerRfc?: string
  ) => {
    setAuthModalProvider({ id: providerId, nombre: providerNombre, rfc: providerRfc });

    const cached = authDocsCache[providerId];
    if (cached && !cached.error) {
      return;
    }

    setAuthDocsCache((prev) => ({
      ...prev,
      [providerId]: { loading: true, rfc: providerRfc, docs: [] },
    }));

    try {
      const res = await apiFetch(`/api/providers/${encodeURIComponent(providerId)}/authorizations`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudieron cargar las autorizaciones del transportista');
      }
      setAuthDocsCache((prev) => ({
        ...prev,
        [providerId]: {
          loading: false,
          rfc: data.providerRfc || providerRfc,
          docs: Array.isArray(data.documents) ? data.documents : [],
        },
      }));
    } catch (err: any) {
      setAuthDocsCache((prev) => ({
        ...prev,
        [providerId]: {
          loading: false,
          error: err.message || 'Error al cargar las autorizaciones',
          rfc: providerRfc,
          docs: [],
        },
      }));
    }
  };

  const currentModalAuthState = authModalProvider ? authDocsCache[authModalProvider.id] : undefined;

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-indigo-50 text-indigo-700 rounded-xl border border-indigo-200">
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-black text-slate-900 tracking-tight">Portal del Cliente</h1>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold">
                Rol: Cliente
              </span>
              {!isAdminPreview && activeClient && (
                <span className="text-xs font-bold text-slate-700">
                  &bull; {activeClient.nombre}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Listado compacto de recolecciones, importes autorizados y consulta de manifiestos y autorizaciones
            </p>
          </div>
        </div>

        {/* Client selector (only visible when Admin previews Client portal) */}
        {isAdminPreview && (
          <div className="flex items-center gap-3">
            <label className="text-xs font-semibold text-slate-600">Empresa Cliente:</label>
            <select
              value={activeClient?.id}
              onChange={(e) => onSelectClient(e.target.value)}
              className="text-xs font-bold rounded-xl border border-slate-300 px-3 py-2 bg-slate-50 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Privacy guarantee */}
      <div className="bg-slate-900 text-slate-200 px-5 py-3 rounded-2xl flex items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>
            <strong>Transparencia y Protección de Datos:</strong> Visualiza los importes autorizados, autorizaciones del transportista y manifiestos formalmente aprobados. Los costos operativos internos y márgenes comerciales están protegidos.
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-mono">RFC: {activeClient?.rfc}</span>
      </div>

      {/* Inline Notice */}
      {clientNotice && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{clientNotice}</span>
          </div>
          <button onClick={() => setClientNotice(null)} className="text-amber-700 hover:text-amber-900">
            ✕
          </button>
        </div>
      )}

      {/* Search and Filters Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[240px] relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por número de pedido, proveedor, número de recepción o factura..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full text-xs rounded-xl border border-slate-300 pl-9 pr-3 py-2 bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="text-xs rounded-xl border border-slate-300 px-3 py-2 bg-white text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-indigo-500"
        >
          <option value="TODOS">Todos los Estados</option>
          <option value="CREADO">CREADO</option>
          <option value="ASIGNANDO">ASIGNANDO</option>
          <option value="EN_PROCESO">EN_PROCESO</option>
          <option value="COMPLETO">COMPLETO</option>
          <option value="FACTURADO">FACTURADO</option>
          <option value="FINALIZADO">FINALIZADO</option>
        </select>
      </div>

      {/* Compact Table View */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-bold">
                <th className="py-3 px-4">Número de Pedido</th>
                <th className="py-3 px-4">Estado Operativo</th>
                <th className="py-3 px-4">Antigüedad</th>
                <th className="py-3 px-4">Manifiesto</th>
                <th className="py-3 px-4">Autorización</th>
                <th className="py-3 px-4">Nº Recepción</th>
                <th className="py-3 px-4">Nº Factura</th>
                <th className="py-3 px-4 text-right">Total Cobrado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No se encontraron órdenes registradas para esta empresa cliente.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => {
                  const sla = calculateSla(o);
                  const approvedManifest =
                    o.manifiestoActual?.status === 'APPROVED'
                      ? o.manifiestoActual
                      : [...o.manifiestos].reverse().find((m) => m.status === 'APPROVED');
                  const assignedProvider = o.proveedorId
                    ? providers.find((p) => p.id === o.proveedorId)
                    : undefined;
                  const providerDisplayName = assignedProvider?.nombre || o.proveedorNombre;

                  return (
                    <tr key={o.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4">
                        <div className="font-mono font-bold text-slate-900">
                          {o.numeroPedido || o.folio}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(o.fechaOrden).toLocaleDateString('es-MX')}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <StatusBadge status={o.estado} size="sm" />
                      </td>

                      <td className="py-3 px-4">
                        <SlaBadge days={sla.days} color={sla.color} label={sla.label} isFinalized={sla.isFinalized} />
                      </td>

                      {/* Columna Manifiesto */}
                      <td className="py-3 px-4">
                        {approvedManifest ? (
                          <div className="space-y-1">
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-semibold">
                              <CheckCircle className="h-3 w-3 text-emerald-600" />
                              <span>Certificado (v{approvedManifest.version})</span>
                            </div>
                            <div>
                              <button
                                type="button"
                                onClick={() => handleOpenManifest(approvedManifest)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline"
                                title={`Abrir ${approvedManifest.fileName} en una nueva pestaña`}
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span>Abrir Manifiesto</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 italic flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            <span>En trámite</span>
                          </div>
                        )}
                      </td>

                      {/* Columna Autorización: muestra nombre del proveedor; al dar clic abre ventana emergente con sus autorizaciones */}
                      <td className="py-3 px-4">
                        {o.proveedorId && providerDisplayName ? (
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenProviderAuthModal(
                                o.proveedorId!,
                                providerDisplayName,
                                assignedProvider?.rfc
                              )
                            }
                            className="inline-flex items-center gap-1.5 text-left text-[11px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50/70 hover:bg-indigo-100/80 border border-indigo-200 px-2.5 py-1 rounded-lg transition"
                            title="Ver autorizaciones del transportista"
                          >
                            <Truck className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                            <span className="max-w-[180px] truncate">{providerDisplayName}</span>
                          </button>
                        ) : (
                          <div className="text-[11px] text-slate-400 italic">
                            Sin asignar
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-700">
                        {o.numeroRecepcion || <span className="text-slate-400 italic">-</span>}
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-700">
                        {o.numeroFacturacion || <span className="text-slate-400 italic">-</span>}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 text-sm">
                        ${o.costoTotalCliente.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap justify-between items-center gap-2">
          <span>Mostrando {filteredOrders.length} de {clientOrders.length} órdenes</span>
          <span className="italic">
            Haga clic en Abrir Manifiesto o en el nombre del proveedor en Autorización para consultar documentos
          </span>
        </div>
      </div>

      {/* Ventana Emergente: Autorizaciones del Transportista (carga bajo demanda) */}
      {authModalProvider && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col border border-slate-200 overflow-hidden">
            {/* Modal Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-indigo-600/30 rounded-xl border border-indigo-500/40 text-indigo-300 shrink-0">
                  <FileCheck className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white truncate">
                    Autorizaciones de {authModalProvider.nombre}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {currentModalAuthState?.rfc || authModalProvider.rfc
                      ? `RFC: ${currentModalAuthState?.rfc || authModalProvider.rfc}`
                      : 'Documentos oficiales del transportista'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalProvider(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              {currentModalAuthState?.loading ? (
                <div className="py-10 text-center">
                  <div className="inline-block h-7 w-7 animate-spin rounded-full border-3 border-solid border-indigo-600 border-r-transparent mb-2" />
                  <p className="text-xs font-semibold text-slate-500">
                    Cargando autorizaciones del transportista...
                  </p>
                </div>
              ) : currentModalAuthState?.error ? (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{currentModalAuthState.error}</span>
                </div>
              ) : !currentModalAuthState || currentModalAuthState.docs.length === 0 ? (
                <div className="py-8 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                  Este transportista aún no cuenta con documentos de autorización cargados.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {currentModalAuthState.docs.map((doc, idx) => {
                    const isPdf =
                      doc.fileType?.includes('pdf') || doc.fileName.toLowerCase().endsWith('.pdf');
                    return (
                      <div
                        key={doc.id || `${doc.fileName}-${idx}`}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 flex-1 min-w-[200px]">
                          <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100 shrink-0">
                            {isPdf ? <FileText className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 break-words">
                              {doc.fileName}
                            </div>
                            {doc.descripcion && (
                              <div className="text-[11px] text-slate-700 mt-0.5">
                                {doc.descripcion}
                              </div>
                            )}
                            <div className="text-[10px] text-slate-400 mt-1">
                              Subido: {new Date(doc.uploadedAt).toLocaleString('es-MX')}
                            </div>
                          </div>
                        </div>

                        {doc.fileDataUrl ? (
                          <button
                            type="button"
                            onClick={() => openDocumentInNewTab(doc.fileDataUrl!, doc.fileName, doc.fileType)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-xs transition shrink-0"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>Ver Archivo</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic shrink-0">
                            Sin archivo adjunto
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 px-5 py-3 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setAuthModalProvider(null)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-semibold transition"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
