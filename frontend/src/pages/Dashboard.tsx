import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { sciAPI, immeublesAPI, lotsAPI, locatairesAPI, bauxAPI, impayesAPI, pennylaneAPI, reportsAPI } from '../services/api'
import type { ImmeubleCarte } from '../components/Patrimoine3D'

// three.js est lourd : la carte 3D se charge à part, après le reste de l'accueil
const PatrimoineAccueil = lazy(() => import('../components/PatrimoineAccueil'))
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from 'recharts'
import { differenceInDays, addMonths } from 'date-fns'
import { Wallet, Gauge, FileSignature, Users, Building2, CreditCard, AlertTriangle, Receipt, ArrowRight } from 'lucide-react'
import { useRole } from '../hooks/useRole'
import { useSci } from '../context/SciContext'
import { PageHeader, KpiTile, Card, EmptyState, fmtMontant, fmtNombre, fmtPourcent, fmtSurface } from '../components/ui'

const INFOBULLE = { borderRadius: '2px', border: '1px solid #E5E5E5', fontSize: '12px', boxShadow: 'none' }

export default function Dashboard() {
  const { isAdmin } = useRole()
  const { data: sciList = [] } = useQuery({ queryKey: ['sci'], queryFn: async () => (await sciAPI.getAll()).data })
  const { data: immeubleList = [] } = useQuery({ queryKey: ['immeubles'], queryFn: async () => (await immeublesAPI.getAll()).data })
  const { data: lotList = [] } = useQuery({ queryKey: ['lots'], queryFn: async () => (await lotsAPI.getAll()).data })
  const { data: locataireList = [] } = useQuery({ queryKey: ['locataires'], queryFn: async () => (await locatairesAPI.getAll()).data })
  const { data: bailList = [] } = useQuery({ queryKey: ['baux'], queryFn: async () => (await bauxAPI.getAll()).data })
  const { data: impayesData } = useQuery({
    queryKey: ['impayes-report'],
    queryFn: async () => (await impayesAPI.getReport()).data,
    staleTime: 60_000,
  })
  // La carte suit la société choisie dans le menu (toutes par défaut)
  const { selectedSciId } = useSci()
  const { data: patrimoine } = useQuery<{ immeubles: ImmeubleCarte[] }>({
    queryKey: ['patrimoine', selectedSciId],
    queryFn: async () => (await reportsAPI.getPatrimoine(selectedSciId ?? undefined)).data,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const { data: treasuryData, isLoading: treasuryLoading, error: treasuryError } = useQuery({
    queryKey: ['treasury'],
    queryFn: async () => (await pennylaneAPI.getTreasury()).data,
    staleTime: 5 * 60_000, // rafraîchi toutes les 5 min
    retry: false,
  })

  const bailsActifs = bailList.filter((b: any) => b.status === 'actif')

  // Lots loués = lots portant un bail actif
  const lotsLoues = new Set(bailsActifs.map((b: any) => b.lot_id))
  const surfaceLot = (l: any) => parseFloat(l?.surface || 0)
  // Surface louée = surface des lots avec bail actif
  const surfaceLouee = lotList.filter((l: any) => lotsLoues.has(l.id)).reduce((s: number, l: any) => s + surfaceLot(l), 0)
  // Surface de référence, immeuble par immeuble : la plus grande des deux
  // (surface déclarée sur la fiche, somme des lots), pour ne jamais dépasser 100 %
  const surfaceBase = immeubleList.reduce((sum: number, imm: any) => {
    const lots = lotList.filter((l: any) => l.immeuble_id === imm.id).reduce((s: number, l: any) => s + surfaceLot(l), 0)
    return sum + Math.max(parseFloat(imm.total_surface || 0), lots)
  }, 0)
  const surfaceVacante = Math.max(0, surfaceBase - surfaceLouee)
  // Lots sans surface (créés depuis le cadastre) : tant qu'il en reste, le taux
  // se calcule en nombre de lots, sinon il serait faussé
  const lotsSansSurface = lotList.filter((l: any) => !(surfaceLot(l) > 0)).length
  const parNombre = lotsSansSurface > 0
  const nbLotsLoues = lotList.filter((l: any) => lotsLoues.has(l.id)).length
  const tauxOccupation = parNombre
    ? (lotList.length ? (nbLotsLoues / lotList.length) * 100 : 0)
    : (surfaceBase > 0 ? Math.min(100, (surfaceLouee / surfaceBase) * 100) : 0)

  const loyerAnnuelTotal = bailsActifs.reduce((sum: number, bail: any) => {
    const loyer = parseFloat(bail.loyer_ht || 0)
    switch (bail.quittancement_frequency) {
      case 'mensuel': return sum + loyer * 12
      case 'trimestriel': return sum + loyer * 4
      case 'annuel': return sum + loyer
      default: return sum + loyer * 12
    }
  }, 0)

  // Revenu mensuel HT = loyer HT + charges HT (ramené au mois)
  const gainMensuelHT = bailsActifs.reduce((sum: number, bail: any) => {
    const loyer    = parseFloat(bail.loyer_ht  || 0)
    const charges  = parseFloat(bail.charges_ht || 0)
    const total    = loyer + charges
    switch (bail.quittancement_frequency) {
      case 'mensuel':     return sum + total
      case 'trimestriel': return sum + total / 3
      case 'annuel':      return sum + total / 12
      default:            return sum + total
    }
  }, 0)

  const loyerParImmeuble = immeubleList.map((immeuble: any) => {
    const bailsImm = bailsActifs.filter((bail: any) => {
      const lot = lotList.find((l: any) => l.id === bail.lot_id)
      return lot?.immeuble_id === immeuble.id
    })
    const loyer = bailsImm.reduce((sum: number, bail: any) => {
      const m = bail.quittancement_frequency === 'mensuel' ? parseFloat(bail.loyer_ht || 0)
              : bail.quittancement_frequency === 'trimestriel' ? parseFloat(bail.loyer_ht || 0) / 3
              : parseFloat(bail.loyer_ht || 0) / 12
      return sum + m
    }, 0)
    return { name: immeuble.name || immeuble.code, ville: immeuble.city || '', loyer: Math.round(loyer) }
  }).filter((item: any) => item.loyer > 0).sort((a: any, b: any) => b.loyer - a.loyer)
  // 10 premiers immeubles, le reste regroupé en une ligne
  const loyersAffiches = loyerParImmeuble.length > 11
    ? [...loyerParImmeuble.slice(0, 10), { name: `Autres (${loyerParImmeuble.length - 10} immeubles)`, ville: '', loyer: loyerParImmeuble.slice(10).reduce((s: number, x: any) => s + x.loyer, 0), autres: true }]
    : loyerParImmeuble
  const loyerMax = Math.max(1, ...loyersAffiches.map((x: any) => x.loyer))

  // Occupation par immeuble : en lots tant qu'un lot n'a pas de surface, sinon en m²
  const occupationParImmeuble = immeubleList.map((immeuble: any) => {
    const lotsImm = lotList.filter((l: any) => l.immeuble_id === immeuble.id)
    const loues = lotsImm.filter((l: any) => lotsLoues.has(l.id))
    const enSurface = lotsImm.length > 0 && lotsImm.every((l: any) => surfaceLot(l) > 0)
    const total = enSurface ? Math.max(parseFloat(immeuble.total_surface || 0), lotsImm.reduce((s: number, l: any) => s + surfaceLot(l), 0)) : lotsImm.length
    const occupe = enSurface ? loues.reduce((s: number, l: any) => s + surfaceLot(l), 0) : loues.length
    return { name: immeuble.name || immeuble.code, ville: immeuble.city || '', enSurface, total, occupe,
      taux: total > 0 ? Math.min(1, occupe / total) : 0, nbLots: lotsImm.length, nbLoues: loues.length }
  }).filter((x: any) => x.nbLots > 0).sort((a: any, b: any) => a.taux - b.taux || b.nbLots - a.nbLots)

  const locataireTypeData = [
    { name: 'Entreprises', value: locataireList.filter((l: any) => l.type === 'entreprise').length },
    { name: 'Particuliers', value: locataireList.filter((l: any) => l.type === 'particulier').length },
  ].filter(item => item.value > 0)

  const today = new Date()
  const bailsExpiringSoon = bailsActifs.filter((bail: any) => {
    if (!bail.end_date) return false
    const endDate = new Date(bail.end_date)
    return endDate >= today && endDate <= addMonths(today, 3)
  })

  const derniersBaux = [...bailList]
    .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
    .slice(0, 5)

  const PIE_COLORS = ['#111111', '#AF9500']

  // Trésorerie : on n'affiche que les sociétés dont les comptes sont lisibles.
  const treasuryScis: any[] = treasuryData?.scis || []
  const scisLisibles = treasuryScis.filter((sci: any) => !sci.error)
  const scisARenouveler = treasuryScis.filter((sci: any) => sci.error).length
  const tresorerieVisible = !treasuryLoading && !treasuryError && scisLisibles.length > 0
  const nomLocataire = (bail: any) =>
    bail.locataire_type === 'entreprise' ? bail.locataire_company_name : `${bail.locataire_first_name} ${bail.locataire_last_name}`

  return (
    <div>
      <PageHeader title="Tableau de bord" subtitle="Vue d'ensemble de votre patrimoine immobilier" />

      {/* Carte 3D du patrimoine : se tait tant qu'aucun immeuble n'est localisé */}
      {(patrimoine?.immeubles?.length ?? 0) > 0 && (
        <Suspense fallback={<div className="mb-6 h-[480px] rounded-[4px] bg-black md:h-[540px]" />}>
          <PatrimoineAccueil key={selectedSciId ?? 'toutes'} immeubles={patrimoine!.immeubles} />
        </Suspense>
      )}

      {/* Indicateurs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <KpiTile label="Revenu mensuel HT" icon={Wallet}
          value={fmtMontant(Math.round(gainMensuelHT), 0)}
          hint={`Annuel : ${fmtMontant(Math.round(loyerAnnuelTotal), 0)} HT`} />
        <KpiTile label="Taux d'occupation" icon={Gauge}
          value={fmtPourcent(tauxOccupation, 1)}
          hint={parNombre
            ? `${fmtNombre(nbLotsLoues)} lot${nbLotsLoues > 1 ? 's' : ''} loué${nbLotsLoues > 1 ? 's' : ''} sur ${fmtNombre(lotList.length)} · ${fmtNombre(lotsSansSurface)} surface${lotsSansSurface > 1 ? 's' : ''} à compléter`
            : `${fmtSurface(surfaceLouee)} loués · ${fmtSurface(surfaceVacante)} vacants`} />
        <KpiTile label="Baux actifs" icon={FileSignature}
          value={fmtNombre(bailsActifs.length)}
          hint={`sur ${lotList.length} lot${lotList.length > 1 ? 's' : ''}`} />
        <KpiTile label="Locataires" icon={Users}
          value={fmtNombre(locataireList.length)}
          hint={`${sciList.length} SCI · ${immeubleList.length} immeuble${immeubleList.length > 1 ? 's' : ''}`} />
      </div>

      {/* Impayés */}
      {(impayesData?.kpis?.total_impayes > 0 || impayesData?.kpis?.nb_en_retard > 0) && (
        <Link to="/impayes" className="block mb-6 no-underline">
          <div className="card flex flex-col sm:flex-row items-start sm:items-center gap-3 p-4 transition-colors hover:bg-akili-ivory"
            style={{ borderLeft: '3px solid #B3261E' }}>
            <AlertTriangle size={20} strokeWidth={1.5} style={{ color: '#B3261E' }} className="shrink-0" aria-hidden />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-neutral-900">
                {impayesData.kpis.nb_en_retard} locataire{impayesData.kpis.nb_en_retard > 1 ? 's' : ''} en retard de paiement
              </p>
              <p className="text-xs mt-0.5 text-neutral-500">
                Total impayé : <span className="tabular-nums font-medium" style={{ color: '#B3261E' }}>{fmtMontant(impayesData.kpis.total_impayes)}</span>
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold font-heading" style={{ color: '#756400' }}>
              Voir les impayés <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
            </span>
          </div>
        </Link>
      )}

      {/* Graphiques */}
      <div className={`grid grid-cols-1 ${locataireTypeData.length > 1 ? 'lg:grid-cols-3' : ''} gap-4 mb-6`}>
        <Card title="Loyers par immeuble, HT par mois" className={locataireTypeData.length > 1 ? 'lg:col-span-2' : ''}>
          {loyersAffiches.length > 0 ? (
            <ul className="space-y-2" aria-label="Loyer mensuel HT par immeuble">
              {loyersAffiches.map((x: any) => (
                <li key={x.name} className="grid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-3 text-sm"
                  title={`${x.name}${x.ville ? `, ${x.ville}` : ''} : ${fmtMontant(x.loyer, 0)} HT par mois`}>
                  <span className="truncate">
                    <span className={x.autres ? 'text-neutral-500' : 'text-neutral-900'}>{x.name}</span>
                    {x.ville && <span className="ml-1.5 text-xs text-neutral-500">{x.ville}</span>}
                  </span>
                  <span className="h-2.5 rounded-sm bg-neutral-100">
                    <span className="block h-full rounded-sm" style={{ width: `${Math.max(1.5, (x.loyer / loyerMax) * 100)}%`, backgroundColor: x.autres ? '#A3A3A3' : '#AF9500' }} />
                  </span>
                  <span className="w-24 text-right tabular-nums text-neutral-900">{fmtMontant(x.loyer, 0)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Aucun bail actif" />
          )}
        </Card>

        {/* Répartition : seulement s'il y a au moins deux catégories à comparer */}
        {locataireTypeData.length > 1 && (
          <Card title="Répartition des locataires">
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={locataireTypeData} cx="50%" cy="45%" outerRadius={65} dataKey="value" strokeWidth={2} stroke="#fff">
                  {locataireTypeData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={INFOBULLE} formatter={(v: number) => fmtNombre(v)} />
                <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: '12px', paddingTop: '8px', color: '#2B2B2B' }} />
              </PieChart>
            </ResponsiveContainer>
          </Card>
        )}
      </div>

      {/* Occupation par immeuble : les plus vacants d'abord */}
      {occupationParImmeuble.length > 0 && (
        <Card className="mb-6" title="Occupation par immeuble"
          actions={
            <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-500">
              <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: '#AF9500' }} />Loué</span>
              <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm bg-neutral-200" />Vacant</span>
            </div>
          }>
          <ul className="space-y-2" aria-label="Occupation par immeuble">
            {occupationParImmeuble.slice(0, 15).map((x: any) => {
              const detail = x.enSurface ? `${fmtSurface(x.occupe)} sur ${fmtSurface(x.total)}` : `${x.nbLoues} lot${x.nbLoues > 1 ? 's' : ''} sur ${x.nbLots}`
              return (
                <li key={x.name + x.ville} className="grid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-3 text-sm"
                  title={`${x.name} : ${fmtPourcent(x.taux * 100, 0)} occupé (${detail})`}>
                  <span className="truncate">
                    <span className="text-neutral-900">{x.name}</span>
                    {x.ville && <span className="ml-1.5 text-xs text-neutral-500">{x.ville}</span>}
                  </span>
                  <span className="flex h-2.5 overflow-hidden rounded-sm bg-neutral-200">
                    {x.taux > 0 && <span className="block h-full" style={{ width: `${x.taux * 100}%`, backgroundColor: '#AF9500' }} />}
                  </span>
                  <span className="w-44 whitespace-nowrap text-right tabular-nums text-neutral-700">{detail}</span>
                </li>
              )
            })}
          </ul>
          {occupationParImmeuble.length > 15 && (
            <p className="mt-3 text-xs text-neutral-500">{occupationParImmeuble.length - 15} autre(s) immeuble(s) entièrement loué(s) ou plus occupé(s).</p>
          )}
        </Card>
      )}

      {/* Alertes + Derniers baux */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6 items-start">
        <Card title="Alertes"
          actions={bailsExpiringSoon.length > 0 ? (
            <span className="badge-vacant">{bailsExpiringSoon.length} bail{bailsExpiringSoon.length > 1 ? 's' : ''}</span>
          ) : undefined}>
          {bailsExpiringSoon.length > 0 ? (
            <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
              {bailsExpiringSoon.map((bail: any) => (
                <li key={bail.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-neutral-900">{bail.code}</p>
                    <p className="text-xs mt-0.5 text-neutral-500 truncate">{nomLocataire(bail)}</p>
                  </div>
                  <span className="badge-vacant tabular-nums">{differenceInDays(new Date(bail.end_date), today)} j restants</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">Aucune échéance de bail dans les trois prochains mois.</p>
          )}
        </Card>

        <Card title="Derniers baux">
          {derniersBaux.length > 0 ? (
            <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
              {derniersBaux.map((bail: any) => (
                <li key={bail.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-neutral-900">{bail.code}</p>
                    <p className="text-xs mt-0.5 text-neutral-500 truncate">{bail.lot_code} · {nomLocataire(bail)}</p>
                  </div>
                  {bail.status === 'actif'
                    ? <span className="badge-actif">Actif</span>
                    : <span className="badge-termine">{bail.status}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">Aucun bail créé.</p>
          )}
        </Card>
      </div>

      {/* Trésorerie Pennylane : seulement si au moins une société a des comptes lisibles */}
      {tresorerieVisible && (
        <Card className="mb-6" title="Trésorerie en direct"
          actions={
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase font-heading text-neutral-500" style={{ letterSpacing: '0.08em' }}>Total consolidé</div>
              <div className="text-xl font-semibold font-heading tabular-nums" style={{ color: (treasuryData?.grand_total || 0) >= 0 ? '#111111' : '#B3261E' }}>
                {fmtMontant(treasuryData?.grand_total || 0)}
              </div>
            </div>
          }>
          <div className="space-y-3">
            {scisLisibles.map((sci: any) => (
              <div key={sci.sci_id}>
                <div className="flex items-center justify-between py-2 border-b border-neutral-200">
                  <span className="text-sm font-medium text-neutral-900">{sci.sci_name}</span>
                  <span className="text-sm font-semibold tabular-nums" style={{ color: sci.total_balance >= 0 ? '#111111' : '#B3261E' }}>
                    {fmtMontant(sci.total_balance || 0)}
                  </span>
                </div>
                {(sci.accounts || []).map((acc: any) => (
                  <div key={acc.id} className="flex items-center justify-between px-3 py-1.5 border-b border-neutral-200">
                    <div className="text-xs text-neutral-500">
                      {acc.name}
                      {acc.iban && <span className="ml-2 font-mono">{acc.iban.slice(-4).padStart(acc.iban.length, '•').slice(-12)}</span>}
                    </div>
                    <span className="text-xs font-medium tabular-nums" style={{ color: acc.balance >= 0 ? '#2B2B2B' : '#B3261E' }}>
                      {fmtMontant(acc.balance)}
                    </span>
                  </div>
                ))}
                {(sci.monthly_flow || []).length > 0 && (
                  <div className="mt-2 mb-3" style={{ height: '60px' }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={sci.monthly_flow} barGap={2} barCategoryGap="20%">
                        <XAxis dataKey="month" tick={{ fontSize: 9, fill: '#6B6B6B' }} tickLine={false} axisLine={false} />
                        <Tooltip
                          formatter={(val: any, name: string) => [
                            fmtMontant(parseFloat(val)),
                            name === 'income' ? 'Encaissements' : 'Dépenses',
                          ]}
                          contentStyle={INFOBULLE}
                        />
                        <Bar dataKey="income"   fill="#111111" radius={[2,2,0,0]} />
                        <Bar dataKey="expenses" fill="#CFCFCF" radius={[2,2,0,0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
      {isAdmin && !treasuryLoading && (treasuryError || scisARenouveler > 0) && (
        <p className="text-xs text-neutral-500 mb-6">
          {treasuryError
            ? 'Trésorerie : connexion Pennylane indisponible.'
            : `Trésorerie : connexion Pennylane à renouveler pour ${scisARenouveler} société${scisARenouveler > 1 ? 's' : ''}.`}
        </p>
      )}

      {/* Accès rapides */}
      <Card title="Accès rapides">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'État locatif',    path: '/etat-locatif',         icon: Building2 },
            { label: 'Encaissements',   path: '/encaissements',        icon: CreditCard },
            { label: 'Impayés',         path: '/impayes',              icon: AlertTriangle },
            { label: 'Compte rendu',    path: '/compte-rendu-gestion', icon: Receipt },
          ].map(({ label, path, icon: Icon }) => (
            <Link key={label} to={path}
              className="flex items-center gap-3 px-4 py-3 border border-neutral-200 rounded-sm no-underline text-sm font-medium text-neutral-900 transition-colors hover:border-akili-gold hover:bg-akili-ivory">
              <Icon size={18} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
              {label}
            </Link>
          ))}
        </div>
      </Card>
    </div>
  )
}
