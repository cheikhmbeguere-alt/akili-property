import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { sciAPI, immeublesAPI, lotsAPI, locatairesAPI, bauxAPI, exportAPI } from '../services/api'
import { useSci } from '../context/SciContext'
import SCIForm from '../components/SCIForm'
import SCIList from '../components/SCIList'
import ImmeubleForm from '../components/ImmeubleForm'
import ImmeubleList from '../components/ImmeubleList'
import LotForm from '../components/LotForm'
import LotList from '../components/LotList'
import LocataireForm from '../components/LocataireForm'
import LocataireList from '../components/LocataireList'
import BailForm from '../components/BailForm'
import BailList from '../components/BailList'
import ImportBaux from '../components/ImportBaux'
import CadastreBiens from '../components/CadastreBiens'
import Protect from '../components/Protect'
import SortieLocataireModal from '../components/SortieLocataireModal'
import EtatLocatifTableau from '../components/EtatLocatifTableau'
import { useRole } from '../hooks/useRole'
import { PageHeader, KpiTile, Spinner } from '../components/ui'
import { Landmark, Building2, KeyRound, User, FileText, Calendar, FileSpreadsheet, Download, X, Plus, AlertTriangle, ClipboardList, MapPin, type LucideIcon } from 'lucide-react'

type TabType = 'etat' | 'sci' | 'immeubles' | 'lots' | 'locataires' | 'baux'

const tabs: { key: TabType; label: string; icon: LucideIcon }[] = [
  { key: 'etat', label: 'État locatif', icon: ClipboardList },
  { key: 'sci', label: 'SCI', icon: Landmark },
  { key: 'immeubles', label: 'Immeubles', icon: Building2 },
  { key: 'lots', label: 'Lots', icon: KeyRound },
  { key: 'locataires', label: 'Locataires', icon: User },
  { key: 'baux', label: 'Baux', icon: FileText },
]

export default function EtatLocatif() {
  const [activeTab, setActiveTab] = useState<TabType>('etat')
  const [showForm, setShowForm] = useState(false)
  const [editingItem, setEditingItem] = useState<any>(null)
  const [editingBailId, setEditingBailId] = useState<number | null>(null)
  const [sortieModal, setSortieModal] = useState<number | null>(null)
  const [exportDate, setExportDate] = useState(() => new Date().toISOString().split('T')[0])
  const [exporting, setExporting] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showCadastre, setShowCadastre] = useState(false)
  const queryClient = useQueryClient()
  const { selectedSciId } = useSci()
  const { canEdit } = useRole()
  const sciFilter = selectedSciId ? { sci_id: selectedSciId } : undefined

  // Fetch données fraîches du bail à modifier (évite les données périmées du cache liste)
  const { data: freshBailData, isLoading: loadingBailEdit } = useQuery({
    queryKey: ['bail-edit', editingBailId],
    queryFn: async () => (await bauxAPI.getById(editingBailId!)).data,
    enabled: !!editingBailId,
    staleTime: 0,
  })

  const handleExport = async () => {
    setExporting(true)
    try {
      await exportAPI.etatLocatif(exportDate)
    } catch (e) {
      alert('Erreur lors de l\'export Excel')
    } finally {
      setExporting(false)
    }
  }

  const { data: sciListAll = [], isLoading: loadingSCI, refetch: refetchSCI } = useQuery({
    queryKey: ['sci'],
    queryFn: async () => (await sciAPI.getAll()).data
  })
  // Quand une SCI est sélectionnée, filtrer la liste SCI aussi
  const sciList = selectedSciId
    ? sciListAll.filter((s: any) => s.id === selectedSciId)
    : sciListAll
  const { data: immeubleList = [], isLoading: loadingImmeubles, refetch: refetchImmeubles } = useQuery({
    queryKey: ['immeubles', selectedSciId],
    queryFn: async () => (await immeublesAPI.getAll(sciFilter)).data
  })
  const { data: lotList = [], isLoading: loadingLots, refetch: refetchLots } = useQuery({
    queryKey: ['lots', selectedSciId],
    queryFn: async () => (await lotsAPI.getAll(sciFilter)).data
  })
  const { data: locataireList = [], isLoading: loadingLocataires, refetch: refetchLocataires } = useQuery({
    queryKey: ['locataires', selectedSciId],
    queryFn: async () => (await locatairesAPI.getAll(sciFilter)).data
  })
  const { data: bailList = [], isLoading: loadingBaux, refetch: refetchBaux } = useQuery({
    queryKey: ['baux', selectedSciId],
    queryFn: async () => (await bauxAPI.getAll(sciFilter)).data
  })

  const createSCI = useMutation({ mutationFn: (data: any) => sciAPI.create(data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['sci'] }); setShowForm(false) } })
  const updateSCI = useMutation({ mutationFn: ({ id, data }: any) => sciAPI.update(id, data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['sci'] }); setShowForm(false); setEditingItem(null) } })
  const deleteSCI = useMutation({ mutationFn: (id: number) => sciAPI.delete(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sci'] }) })

  const createImmeuble = useMutation({ mutationFn: (data: any) => immeublesAPI.create(data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['immeubles'] }); setShowForm(false) } })
  const updateImmeuble = useMutation({ mutationFn: ({ id, data }: any) => immeublesAPI.update(id, data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['immeubles'] }); setShowForm(false); setEditingItem(null) } })
  const deleteImmeuble = useMutation({ mutationFn: (id: number) => immeublesAPI.delete(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['immeubles'] }) })

  const createLot = useMutation({ mutationFn: (data: any) => lotsAPI.create(data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['lots'] }); setShowForm(false) } })
  const updateLot = useMutation({ mutationFn: ({ id, data }: any) => lotsAPI.update(id, data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['lots'] }); setShowForm(false); setEditingItem(null) } })
  const deleteLot = useMutation({ mutationFn: (id: number) => lotsAPI.delete(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['lots'] }) })

  const createLocataire = useMutation({ mutationFn: (data: any) => locatairesAPI.create(data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['locataires'] }); setShowForm(false) } })
  const updateLocataire = useMutation({ mutationFn: ({ id, data }: any) => locatairesAPI.update(id, data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['locataires'] }); setShowForm(false); setEditingItem(null) } })
  const deleteLocataire = useMutation({ mutationFn: (id: number) => locatairesAPI.delete(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['locataires'] }) })

  const createBail = useMutation({ mutationFn: (data: any) => bauxAPI.create(data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['baux'] }); queryClient.invalidateQueries({ queryKey: ['lots'] }); setShowForm(false) } })
  const updateBail = useMutation({ mutationFn: ({ id, data }: any) => bauxAPI.update(id, data), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['baux'] }); queryClient.invalidateQueries({ queryKey: ['bail-edit'] }); setShowForm(false); setEditingItem(null); setEditingBailId(null) } })
  const deleteBail = useMutation({ mutationFn: (id: number) => bauxAPI.delete(id), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['baux'] }); queryClient.invalidateQueries({ queryKey: ['lots'] }) } })

  const handleSubmit = async (data: any) => {
    if (activeTab === 'sci') editingItem ? await updateSCI.mutateAsync({ id: editingItem.id, data }) : await createSCI.mutateAsync(data)
    else if (activeTab === 'immeubles') editingItem ? await updateImmeuble.mutateAsync({ id: editingItem.id, data }) : await createImmeuble.mutateAsync(data)
    else if (activeTab === 'lots') editingItem ? await updateLot.mutateAsync({ id: editingItem.id, data }) : await createLot.mutateAsync(data)
    else if (activeTab === 'locataires') editingItem ? await updateLocataire.mutateAsync({ id: editingItem.id, data }) : await createLocataire.mutateAsync(data)
    else editingItem ? await updateBail.mutateAsync({ id: editingItem.id, data }) : await createBail.mutateAsync(data)
    queryClient.invalidateQueries({ queryKey: ['etat-locatif'] })
  }

  const handleEdit = (item: any) => {
    setEditingItem(item)
    setShowForm(true)
    if (activeTab === 'baux') setEditingBailId(item.id)
  }
  const handleCancel = () => { setShowForm(false); setEditingItem(null); setEditingBailId(null) }
  const handleDelete = async (id: number) => {
    if (activeTab === 'sci') await deleteSCI.mutateAsync(id)
    else if (activeTab === 'immeubles') await deleteImmeuble.mutateAsync(id)
    else if (activeTab === 'lots') await deleteLot.mutateAsync(id)
    else if (activeTab === 'locataires') await deleteLocataire.mutateAsync(id)
    else await deleteBail.mutateAsync(id)
  }
  const handleTabChange = (tab: TabType) => { setActiveTab(tab); setShowForm(false); setEditingItem(null); setEditingBailId(null) }

  // Depuis l'état locatif : ouvre le bail (ou le lot vacant) dans son formulaire existant.
  // Sans droit d'édition, on bascule simplement sur l'onglet concerné.
  const openBailFromEtat = (bailId: number) => {
    setActiveTab('baux')
    if (!canEdit) { setShowForm(false); setEditingItem(null); setEditingBailId(null); return }
    setEditingItem({ id: bailId })
    setEditingBailId(bailId)
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const openLotFromEtat = (lotId: number) => {
    const lot = lotList.find((l: any) => l.id === lotId)
    setActiveTab('lots')
    setEditingBailId(null)
    if (!canEdit || !lot) { setShowForm(false); setEditingItem(null); return }
    setEditingItem(lot)
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const isLoading = activeTab === 'etat' ? false : activeTab === 'sci' ? loadingSCI : activeTab === 'immeubles' ? loadingImmeubles : activeTab === 'lots' ? loadingLots : activeTab === 'locataires' ? loadingLocataires : loadingBaux
  const bailsActifs = bailList.filter((b: any) => b.status === 'actif').length

  const addLabel = activeTab === 'sci' ? 'Nouvelle SCI' : activeTab === 'immeubles' ? 'Nouvel immeuble' : activeTab === 'lots' ? 'Nouveau lot' : activeTab === 'locataires' ? 'Nouveau locataire' : 'Nouveau bail'

  const formTitle = editingItem
    ? (activeTab === 'sci' ? 'Modifier la SCI' : activeTab === 'immeubles' ? "Modifier l'immeuble" : activeTab === 'lots' ? 'Modifier le lot' : activeTab === 'locataires' ? 'Modifier le locataire' : 'Modifier le bail')
    : (activeTab === 'sci' ? 'Créer une nouvelle SCI' : activeTab === 'immeubles' ? 'Créer un nouvel immeuble' : activeTab === 'lots' ? 'Créer un nouveau lot' : activeTab === 'locataires' ? 'Créer un nouveau locataire' : 'Créer un nouveau bail')

  const statCards: { label: string; value: number; icon: LucideIcon }[] = [
    { label: 'SCI', value: sciList.length, icon: Landmark },
    { label: 'Immeubles', value: immeubleList.length, icon: Building2 },
    { label: 'Lots', value: lotList.length, icon: KeyRound },
    { label: 'Locataires', value: locataireList.length, icon: User },
    { label: 'Baux actifs', value: bailsActifs, icon: FileText },
  ]

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-3">
          <Spinner size={28} />
          <p className="text-sm" style={{ color: '#6B6B6B' }}>Chargement...</p>
        </div>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="État locatif"
        subtitle={activeTab === 'etat' ? 'Situation locative lot par lot, à la date choisie' : 'Gestion de vos SCI, immeubles, lots, locataires et baux'}
        actions={<>
          {/* Export Excel */}
          <div className="flex items-center gap-2 bg-white border border-neutral-300 rounded-sm px-2.5 py-1">
            <Calendar size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
            <input
              type="date"
              lang="fr"
              value={exportDate}
              onChange={e => setExportDate(e.target.value)}
              className="text-sm border-0 outline-none bg-transparent text-neutral-900"
              style={{ width: '130px' }}
            />
            <button
              onClick={handleExport}
              disabled={exporting}
              className="btn-ghost text-xs"
            >
              <FileSpreadsheet size={16} strokeWidth={1.5} aria-hidden />
              {exporting ? 'Export…' : 'Excel'}
            </button>
          </div>
          {activeTab !== 'etat' && (
          <button
            onClick={() => { if (showForm) { handleCancel() } else { setShowForm(true) } }}
            className={showForm ? 'btn-secondary' : 'btn-primary'}
          >
            {showForm ? <><X size={16} strokeWidth={1.5} aria-hidden /> Annuler</> : <><Plus size={16} strokeWidth={1.5} aria-hidden /> {addLabel}</>}
          </button>
          )}
        </>}
      />

      {/* Indicateurs (onglets de gestion) */}
      {activeTab !== 'etat' && (
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        {statCards.map((s) => (
          <button
            key={s.label}
            type="button"
            className="text-left font-sans hover:opacity-90 transition-opacity"
            onClick={() => handleTabChange(s.label.toLowerCase().replace('baux actifs', 'baux').replace('é', 'e') as TabType)}
          >
            <KpiTile label={s.label} value={s.value} icon={s.icon} />
          </button>
        ))}
      </div>
      )}

      {/* Onglets */}
      <div className="border-b mb-4 overflow-x-auto" style={{ borderColor: '#E5E5E5' }}>
        <nav className="flex gap-0 min-w-max">
          {tabs.map((tab) => {
            const count = tab.key === 'etat' ? null : tab.key === 'sci' ? sciList.length : tab.key === 'immeubles' ? immeubleList.length : tab.key === 'lots' ? lotList.length : tab.key === 'locataires' ? locataireList.length : bailList.length
            const isActive = activeTab === tab.key
            return (
              <button
                key={tab.key}
                onClick={() => handleTabChange(tab.key)}
                className={`flex items-center gap-1.5 px-3 sm:px-4 py-2.5 whitespace-nowrap transition-colors ${isActive ? 'tab-active' : 'tab-inactive'}`}
              >
                <tab.icon size={16} strokeWidth={1.5} className={isActive ? 'text-akili-gold' : 'text-neutral-700'} aria-hidden />
                {tab.label}
                {count !== null && <span
                  className="px-1.5 py-0.5 rounded-sm font-medium tabular-nums font-sans"
                  style={{
                    backgroundColor: isActive ? '#111111' : '#F2F2F2',
                    color: isActive ? '#FFFFFF' : '#6B6B6B',
                    fontSize: '10px',
                  }}
                >
                  {count}
                </span>}
              </button>
            )
          })}
        </nav>
      </div>

      {/* Formulaire */}
      {showForm && (
        <div className="card p-5 mb-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="section-title">{formTitle}</h3>
            <button onClick={handleCancel} className="btn-ghost" aria-label="Fermer">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
          {activeTab === 'sci' ? <SCIForm onSubmit={handleSubmit} onCancel={handleCancel} initialData={editingItem} isEdit={!!editingItem} />
            : activeTab === 'immeubles' ? <ImmeubleForm onSubmit={handleSubmit} onCancel={handleCancel} initialData={editingItem} isEdit={!!editingItem} />
            : activeTab === 'lots' ? <LotForm onSubmit={handleSubmit} onCancel={handleCancel} initialData={editingItem} isEdit={!!editingItem} />
            : activeTab === 'locataires' ? <LocataireForm onSubmit={handleSubmit} onCancel={handleCancel} initialData={editingItem} isEdit={!!editingItem} />
            : loadingBailEdit
              ? <div className="flex items-center gap-2 py-4 text-sm" style={{ color: '#6B6B6B' }}>
                  <Spinner size={16} />
                  Chargement du bail…
                </div>
              : <BailForm
                  key={freshBailData ? `bail-${editingBailId}-loaded` : `bail-${editingBailId}`}
                  onSubmit={handleSubmit}
                  onCancel={handleCancel}
                  initialData={freshBailData || editingItem}
                  isEdit={!!editingItem}
                />}
        </div>
      )}

      {/* État locatif (onglet par défaut) */}
      {activeTab === 'etat' && (
        <EtatLocatifTableau
          date={exportDate}
          onOpenBail={openBailFromEtat}
          onOpenLot={openLotFromEtat}
          onGoLots={() => handleTabChange('lots')}
        />
      )}

      {/* Liste */}
      {activeTab !== 'etat' && (
      <div className="card">
        <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: '#E5E5E5' }}>
          <h3 className="section-title text-sm">
            {activeTab === 'sci' ? 'Liste des SCI' : activeTab === 'immeubles' ? 'Liste des immeubles' : activeTab === 'lots' ? 'Liste des lots' : activeTab === 'locataires' ? 'Liste des locataires' : 'Liste des baux'}
          </h3>
          {(activeTab === 'immeubles' || activeTab === 'lots') && sciListAll.length > 0 && (
            <Protect minRole="editor">
              <button onClick={() => setShowCadastre(true)} className="btn-secondary text-xs px-3 py-1.5">
                <MapPin size={16} strokeWidth={1.5} aria-hidden /> Depuis le cadastre
              </button>
            </Protect>
          )}
          {activeTab === 'baux' && (
            <div className="flex items-center gap-3">
              <span className="text-xs" style={{ color: '#6B6B6B' }}>
                {bailsActifs} actif{bailsActifs > 1 ? 's' : ''} · {bailList.length} total
              </span>
              <button
                onClick={() => setShowImport(true)}
                className="btn-secondary text-xs px-3 py-1.5">
                <Download size={16} strokeWidth={1.5} aria-hidden /> Import Excel
              </button>
            </div>
          )}
        </div>
        <div>
          {activeTab === 'sci' ? <SCIList sciList={sciList} onEdit={handleEdit} onDelete={handleDelete} onRefresh={refetchSCI} />
            : activeTab === 'immeubles' ? <ImmeubleList immeubleList={immeubleList} onEdit={handleEdit} onDelete={handleDelete} onRefresh={refetchImmeubles} />
            : activeTab === 'lots' ? <LotList lotList={lotList} onEdit={handleEdit} onDelete={handleDelete} onRefresh={refetchLots} />
            : activeTab === 'locataires' ? <LocataireList locataireList={locataireList} onEdit={handleEdit} onDelete={handleDelete} onRefresh={refetchLocataires} />
            : <BailList bailList={bailList} onEdit={handleEdit} onDelete={handleDelete} onRefresh={refetchBaux} onSortie={(bailId) => setSortieModal(bailId)} />}
        </div>
      </div>
      )}

      {/* Modal sortie locataire */}
      {sortieModal !== null && (
        <SortieLocataireModal
          bailId={sortieModal}
          onClose={() => setSortieModal(null)}
          onSuccess={() => {
            setSortieModal(null)
            refetchBaux()
            queryClient.invalidateQueries({ queryKey: ['lots', selectedSciId] })
          }}
        />
      )}

      {/* Import Excel modal */}
      {showCadastre && (
        <CadastreBiens sciList={sciListAll} sciInitiale={selectedSciId ?? null} onClose={() => setShowCadastre(false)} />
      )}

      {showImport && (
        <ImportBaux
          onClose={() => setShowImport(false)}
          onImported={() => { queryClient.invalidateQueries({ queryKey: ['baux'] }); setShowImport(false) }}
        />
      )}

      {/* Message prérequis */}
      {activeTab === 'baux' && (lotList.length === 0 || locataireList.length === 0) && (
        <div className="mt-4 p-4 rounded flex items-start gap-3" style={{ backgroundColor: '#FBEBD6' }}>
          <AlertTriangle size={16} strokeWidth={1.5} className="mt-0.5 flex-shrink-0" style={{ color: '#B26A00' }} aria-hidden />
          <div>
            <p className="text-sm font-medium" style={{ color: '#B26A00' }}>Prérequis manquants</p>
            <p className="text-sm mt-0.5" style={{ color: '#B26A00' }}>
              Vous devez d'abord créer au moins un lot et un locataire avant de pouvoir créer des baux.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
