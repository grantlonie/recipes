import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import {
  ChatBubbleBottomCenterTextIcon,
  ChevronDownIcon,
  DocumentTextIcon,
  EllipsisVerticalIcon,
  PencilSquareIcon,
  ShareIcon,
  Square3Stack3DIcon,
  StarIcon as StarIconOutline,
  TrashIcon,
} from '@heroicons/react/24/outline'
import { StarIcon as StarIconSolid } from '@heroicons/react/24/solid'

import { deleteRecipe, getScaledRecipe, updateRecipeMetadata } from './api'
import { useAuth } from './AuthContext'
import { AddCatalogIngredientDialog } from './components/AddCatalogIngredientDialog'
import { BookmarkButton } from './components/BookmarkButton'
import { ConfirmDialog } from './components/ConfirmDialog'
import { Dialog } from './components/Dialog'
import { HydrationPopover } from './components/HydrationPopover'
import { IconButton } from './components/IconButton'
import { Popover } from './components/Popover'
import { SourceDialog } from './components/SourceDialog'
import { UnitSystemToggle } from './components/UnitSystemToggle'
import { extractCookwareTokens } from './cooklangCookware'
import { getRecipeBlocks } from './cooklangEditor'
import { extractTokens, formatIngredientLabel } from './cooklangTokens'
import {
  extractTimerTokens,
  formatTimerLabel,
  timerAttrsToDurationMs,
  type TimerAttrs,
} from './cooklangTimers'
import { useIngredientCatalog } from './IngredientCatalogContext'
import { titleCaseIngredient } from './ingredientDisplay'
import { useRecipeDetailHeader } from './RecipeDetailHeaderContext'
import { useRecipeListState } from './RecipeListContext'
import { useRecipeSync } from './RecipeSyncContext'
import { loadRecipeStaleFirst, purgeRecipeIfDeleted, revalidateRecipe, storeRecipe } from './sync'
import {
  cardClassName,
  panelClassName,
  stepCookwareMarkerClassName,
  stepIngredientMarkerClassName,
  stepTimerMarkerClassName,
} from './themeClasses'
import {
  builtinScaleId,
  createCustomScaleOption,
  defaultScaleOption,
  formatScaleMultiplier,
  isNamedScaleOption,
  mergeScalePrefs,
  scaleOptionsForPersist,
  type RecipeScalePrefs,
  type ScaleOption,
} from './scalePrefs'
import type { CatalogIngredient, Ingredient, RecipeDetail, UnitSystem } from './types'
import {
  densityForName,
  detectRecipeUnitSystem,
  formatDisplayAmount,
  formatIngredientAmount,
  hasUsableDensity,
  ingredientNeedsDensity,
  prefersFluidVolume,
  prefersTablespoons,
} from './units'
import { useTimer } from './TimerContext'
import { useUnitSystem } from './UnitSystemContext'
import { isRefFile, resolveRefDisplay } from './importMapping'

const ICON_CLASS = 'h-5 w-5'

const SCALE_ROW_ICON_CLASS = 'h-3.5 w-3.5'
const SCALE_ROW_BUTTON_CLASS = '!h-7 !w-7'
const SCALE_TRIGGER_CLASS =
  'inline-flex items-center gap-1 border-0 bg-transparent py-0.5 text-xs font-semibold tabular-nums text-orange-600 focus:outline-none focus:ring-0 dark:text-orange-300'

const STEP_MARKER_CLASS = {
  cookware: stepCookwareMarkerClassName,
  ingredient: stepIngredientMarkerClassName,
  timer: stepTimerMarkerClassName,
} as const

type StepMarker = {
  index: number
  ingredientName?: string
  length: number
  text: string
  timerAttrs?: TimerAttrs
  type: keyof typeof STEP_MARKER_CLASS
}

interface StepRenderOptions {
  catalog: CatalogIngredient[]
  onIngredientClick?: (name: string) => void
  onTimerClick?: (timer: TimerAttrs) => void
  preferFluidVolume: boolean
  preferSmallSpoons: boolean
  unitSystem: UnitSystem
}

export function RecipePage() {
  const { '*': slug = '' } = useParams()
  const { auth } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { addRecentRecipe, removeRecentRecipe } = useRecipeListState()
  const { notifyLocalChange, revision, sync } = useRecipeSync()
  const { openDialog, start: startTimer } = useTimer()
  const { preferSmallSpoons, setUnitSystem, unitSystem } = useUnitSystem()

  function handleTimerClick(timer: TimerAttrs) {
    const durationMs = timerAttrsToDurationMs(timer)
    if (durationMs == null) {
      return
    }
    startTimer(durationMs, formatTimerLabel(timer))
    openDialog()
  }
  const { ingredients: catalog } = useIngredientCatalog()
  const { setTitle, setTitleInHeader } = useRecipeDetailHeader()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const recipeQuery = useQuery({
    enabled: Boolean(slug),
    queryFn: () =>
      loadRecipeStaleFirst(slug, updated => queryClient.setQueryData(['recipe', slug], updated)),
    queryKey: ['recipe', slug],
    retry: false,
  })
  const [selectedScaleId, setSelectedScaleId] = useState(builtinScaleId(1))
  const [localHydrationPercent, setLocalHydrationPercent] = useState<number | null>(null)
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(() => new Set())
  const [cookwareDialogOpen, setCookwareDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [notesDialogOpen, setNotesDialogOpen] = useState(false)
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [sourceDialogOpen, setSourceDialogOpen] = useState(false)
  const [manualUnitSystem, setManualUnitSystem] = useState<UnitSystem | null>(null)
  const [editingIngredientName, setEditingIngredientName] = useState<string | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  const scaleSlugRef = useRef<string | null>(null)
  const scalePrefs = useMemo(
    () => mergeScalePrefs(recipeQuery.data?.metadata),
    [recipeQuery.data?.metadata]
  )
  const selectedScale =
    scalePrefs.options.find(option => option.id === selectedScaleId) ??
    defaultScaleOption(scalePrefs)
  const scaleFactor = selectedScale.value
  const baseServings = recipeQuery.data?.servings ?? 1
  const targetServings = baseServings * scaleFactor
  const isScaled = scaleFactor !== 1
  const savedHydrationPercent =
    recipeQuery.data?.hydration?.percent == null
      ? null
      : Math.round(recipeQuery.data.hydration.percent)
  const hydrationPercent = localHydrationPercent ?? savedHydrationPercent ?? 0
  const isHydrationAdjusted =
    savedHydrationPercent != null && hydrationPercent !== savedHydrationPercent
  const useScaledPreview = isScaled || isHydrationAdjusted
  const scaledQuery = useQuery({
    enabled: Boolean(slug) && useScaledPreview,
    placeholderData: (previousData, previousQuery) =>
      useScaledPreview && previousQuery?.queryKey[1] === slug ? previousData : undefined,
    queryFn: () =>
      getScaledRecipe(slug, {
        hydration: isHydrationAdjusted ? hydrationPercent : undefined,
        servings: isScaled ? targetServings : undefined,
      }),
    queryKey: [
      'recipe',
      slug,
      'scale',
      isScaled ? targetServings : null,
      isHydrationAdjusted ? hydrationPercent : null,
    ],
  })
  const bookmarkMutation = useMutation({
    mutationFn: () => updateRecipeMetadata(slug, { bookmarked: !recipeQuery.data?.bookmarked }),
    onSuccess: async recipe => {
      queryClient.setQueryData(['recipe', slug], recipe)
      await storeRecipe(recipe)
      notifyLocalChange()
    },
  })
  const dismissReviewMutation = useMutation({
    mutationFn: () => updateRecipeMetadata(slug, { review: [] }),
    onSuccess: async recipe => {
      queryClient.setQueryData(['recipe', slug], recipe)
      await storeRecipe(recipe)
      notifyLocalChange()
    },
  })
  const scalePrefsMutation = useMutation({
    mutationFn: (prefs: RecipeScalePrefs) =>
      updateRecipeMetadata(slug, {
        scale_default: prefs.defaultOptionId,
        scale_options: scaleOptionsForPersist(prefs.options),
      }),
    onSuccess: async recipe => {
      queryClient.setQueryData(['recipe', slug], recipe)
      await storeRecipe(recipe)
      notifyLocalChange()
    },
  })
  const deleteMutation = useMutation({
    mutationFn: () => deleteRecipe(slug),
    onSuccess: async () => {
      removeRecentRecipe(slug)
      await sync()
      navigate('/')
    },
  })
  const recipe = (useScaledPreview ? scaledQuery.data : undefined) ?? recipeQuery.data
  useEffect(() => {
    setImageFailed(false)
  }, [recipe?.image])
  const fluidVolumePreferred = prefersFluidVolume(recipe?.tags)
  const originalUnitSystem = useMemo(
    () => (recipe ? detectRecipeUnitSystem(recipe.ingredients) : null),
    [recipe]
  )
  const preferredNeedsDensity = useMemo(() => {
    if (!recipe) {
      return [] as Ingredient[]
    }
    return recipe.ingredients.filter(ingredient =>
      ingredientNeedsDensity(ingredient.unit, unitSystem, fluidVolumePreferred)
    )
  }, [fluidVolumePreferred, recipe, unitSystem])
  const shouldOverrideToOriginal =
    manualUnitSystem == null &&
    originalUnitSystem != null &&
    preferredNeedsDensity.length > 0 &&
    !preferredNeedsDensity.some(ingredient => hasUsableDensity(ingredient.name, catalog))
  const effectiveUnitSystem: UnitSystem =
    manualUnitSystem ??
    (shouldOverrideToOriginal && originalUnitSystem ? originalUnitSystem : unitSystem)
  const densityGapNames = useMemo(() => {
    if (!recipe) {
      return new Set<string>()
    }
    const names = new Set<string>()
    for (const ingredient of recipe.ingredients) {
      if (
        ingredientNeedsDensity(ingredient.unit, effectiveUnitSystem, fluidVolumePreferred) &&
        !hasUsableDensity(ingredient.name, catalog)
      ) {
        names.add(ingredient.name)
      }
    }
    return names
  }, [catalog, effectiveUnitSystem, fluidVolumePreferred, recipe])

  useEffect(() => {
    if (!recipeQuery.data) {
      return
    }
    addRecentRecipe(recipeQuery.data)
    if (scaleSlugRef.current === slug) {
      return
    }
    scaleSlugRef.current = slug
    setSelectedScaleId(defaultScaleOption(mergeScalePrefs(recipeQuery.data.metadata)).id)
  }, [addRecentRecipe, recipeQuery.data, slug])

  useEffect(() => {
    setCompletedSteps(new Set())
    setLocalHydrationPercent(null)
    setManualUnitSystem(null)
    setEditingIngredientName(null)
  }, [slug])

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [slug])

  useEffect(() => {
    const title = recipeQuery.data?.title ?? ''
    setTitle(title)
    return () => setTitle('')
  }, [recipeQuery.data?.title, setTitle])

  useEffect(() => {
    const element = titleRef.current
    if (!element || !recipeQuery.data?.title) {
      setTitleInHeader(false)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => setTitleInHeader(!entry.isIntersecting),
      { rootMargin: '-56px 0px 0px 0px', threshold: 0 }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [recipeQuery.data?.title, setTitleInHeader])

  useEffect(() => {
    if (!slug || recipeQuery.isLoading) {
      return
    }
    if (recipeQuery.isError || !recipeQuery.data) {
      removeRecentRecipe(slug)
      navigate('/', { replace: true })
    }
  }, [
    navigate,
    recipeQuery.data,
    recipeQuery.isError,
    recipeQuery.isLoading,
    removeRecentRecipe,
    slug,
  ])

  useEffect(() => {
    if (!slug || revision === 0) {
      return
    }
    let cancelled = false
    void (async () => {
      const deleted = await purgeRecipeIfDeleted(slug)
      if (cancelled) {
        return
      }
      if (deleted) {
        queryClient.removeQueries({ queryKey: ['recipe', slug] })
        removeRecentRecipe(slug)
        navigate('/', { replace: true })
        return
      }
      const updated = await revalidateRecipe(slug)
      if (cancelled) {
        return
      }
      if (updated) {
        queryClient.setQueryData(['recipe', slug], updated)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [navigate, queryClient, removeRecentRecipe, revision, slug])

  function handleHydrationPercentChange(percent: number) {
    if (savedHydrationPercent != null && percent === savedHydrationPercent) {
      setLocalHydrationPercent(null)
      return
    }
    setLocalHydrationPercent(percent)
  }

  function persistScalePrefs(next: RecipeScalePrefs) {
    const current = queryClient.getQueryData<RecipeDetail>(['recipe', slug])
    if (current) {
      const metadata = { ...current.metadata }
      const persisted = scaleOptionsForPersist(next.options)
      if (persisted.length) {
        metadata.scale_options = persisted
      } else {
        delete metadata.scale_options
      }
      if (next.defaultOptionId) {
        metadata.scale_default = next.defaultOptionId
      } else {
        delete metadata.scale_default
      }
      queryClient.setQueryData(['recipe', slug], { ...current, metadata })
    }
    scalePrefsMutation.mutate(next)
  }

  function handleSelectScale(optionId: string) {
    setSelectedScaleId(optionId)
  }

  function handleToggleScaleDefault(optionId: string) {
    const nextDefault = scalePrefs.defaultOptionId === optionId ? null : optionId
    persistScalePrefs({ ...scalePrefs, defaultOptionId: nextDefault })
  }

  function handleRenameScale(optionId: string, label: string) {
    const trimmed = label.trim()
    if (!trimmed) {
      return
    }
    persistScalePrefs({
      ...scalePrefs,
      options: scalePrefs.options.map(option =>
        option.id === optionId ? { ...option, label: trimmed } : option
      ),
    })
  }

  function handleAddScale(value: number) {
    const option = createCustomScaleOption(value)
    const next: RecipeScalePrefs = {
      ...scalePrefs,
      options: [...scalePrefs.options, option],
    }
    setSelectedScaleId(option.id)
    persistScalePrefs(next)
  }

  function handleDeleteScale(optionId: string) {
    const remaining = scalePrefs.options.filter(option => option.id !== optionId)
    const next: RecipeScalePrefs = {
      defaultOptionId: scalePrefs.defaultOptionId === optionId ? null : scalePrefs.defaultOptionId,
      options: remaining,
    }
    if (selectedScaleId === optionId) {
      setSelectedScaleId(defaultScaleOption(next).id)
    }
    persistScalePrefs(next)
  }

  if (recipeQuery.isLoading && !recipeQuery.data) {
    return (
      <p className={`rounded-2xl p-6 text-stone-600 dark:text-stone-400 ${panelClassName}`}>
        Loading recipe...
      </p>
    )
  }

  if (!recipe) {
    return null
  }

  const blocks = getRecipeBlocks(recipe)
  const introNotes = descriptionNotes(recipe)
  const source = resolveSource(recipe)
  const hydrationPreviewError =
    isHydrationAdjusted && scaledQuery.isError
      ? scaledQuery.error instanceof Error
        ? scaledQuery.error.message
        : 'Could not update hydration.'
      : null
  const hasCookware = recipe.cookware.length > 0
  const hasNotes = introNotes.length > 0

  return (
    <article className="space-y-8 pb-8">
      <section className={`${cardClassName} overflow-hidden p-0!`}>
        {recipe.image ? (
          <div className="relative">
            {imageFailed ? (
              <div className="flex h-[250px] w-full items-center justify-center bg-orange-100 sm:h-[320px] dark:bg-stone-800">
                <img
                  alt=""
                  className="h-24 w-24 object-contain opacity-90"
                  src="/web-app-icon-512.png"
                />
              </div>
            ) : (
              <img
                alt=""
                className="h-[250px] w-full object-cover sm:h-auto sm:max-h-[420px]"
                onError={() => setImageFailed(true)}
                referrerPolicy="no-referrer"
                src={recipe.image}
              />
            )}
            <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-full bg-black/55 p-1 backdrop-blur-sm">
              {renderCardActions('onMedia')}
            </div>
          </div>
        ) : recipe.image_pending ? (
          <div className="relative">
            <div className="flex h-[250px] w-full flex-col items-center justify-center gap-2 bg-orange-100 sm:h-[320px] dark:bg-stone-800">
              <img
                alt=""
                className="h-24 w-24 object-contain opacity-90"
                src="/web-app-icon-512.png"
              />
              <p className="text-sm font-medium text-stone-600 dark:text-stone-300">Image soon</p>
            </div>
            <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-full bg-black/55 p-1 backdrop-blur-sm">
              {renderCardActions('onMedia')}
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-1 p-4 pb-0">{renderCardActions('default')}</div>
        )}
        <div className="p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight" ref={titleRef}>
                {recipe.title}
              </h1>
              {recipe.cook_time ? (
                <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                  {recipe.cook_time}
                </p>
              ) : null}
            </div>
            {auth.authenticated ? (
              <Popover
                align="right"
                onClose={() => setOverflowOpen(false)}
                open={overflowOpen}
                trigger={
                  <IconButton
                    aria-expanded={overflowOpen}
                    aria-haspopup="menu"
                    aria-label="Recipe actions"
                    icon={<EllipsisVerticalIcon aria-hidden="true" className={ICON_CLASS} />}
                    onClick={() => setOverflowOpen(open => !open)}
                  />
                }
              >
                <div className="py-1" role="menu">
                  <Link
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-stone-700 transition hover:bg-orange-50 dark:text-stone-200 dark:hover:bg-stone-700"
                    onClick={() => setOverflowOpen(false)}
                    role="menuitem"
                    to={`/recipes/edit/${slug}`}
                  >
                    <PencilSquareIcon
                      aria-hidden="true"
                      className="h-5 w-5 text-orange-600 dark:text-orange-400"
                    />
                    Edit
                  </Link>
                  <button
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950/40"
                    disabled={deleteMutation.isPending}
                    onClick={() => {
                      setOverflowOpen(false)
                      setDeleteDialogOpen(true)
                    }}
                    role="menuitem"
                    type="button"
                  >
                    <TrashIcon aria-hidden="true" className="h-5 w-5" />
                    Delete
                  </button>
                </div>
              </Popover>
            ) : null}
          </div>
        </div>
      </section>

      {recipe.review?.length ? (
        <section className="rounded-xl bg-amber-50 px-4 py-3 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                Needs review
              </h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-950 dark:text-amber-100">
                {recipe.review.map(item => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            {auth.authenticated ? (
              <div className="flex shrink-0 flex-wrap gap-2">
                <Link
                  className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-amber-950 ring-1 ring-amber-200 transition hover:bg-amber-100 dark:bg-amber-900/50 dark:text-amber-50 dark:ring-amber-800 dark:hover:bg-amber-900"
                  to={`/recipes/edit/${slug}`}
                >
                  Edit
                </Link>
                <button
                  className="rounded-lg bg-amber-900 px-3 py-1.5 text-sm font-semibold text-amber-50 transition hover:bg-amber-800 disabled:opacity-50 dark:bg-amber-100 dark:text-amber-950 dark:hover:bg-white"
                  disabled={dismissReviewMutation.isPending}
                  onClick={() => dismissReviewMutation.mutate()}
                  type="button"
                >
                  Looks fine
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <ConfirmDialog
        confirmLabel="Delete"
        confirmVariant="danger"
        confirming={deleteMutation.isPending}
        confirmingLabel="Deleting..."
        description={<>Delete &ldquo;{recipe.title}&rdquo;? This cannot be undone.</>}
        onCancel={() => setDeleteDialogOpen(false)}
        onConfirm={() => void handleDelete()}
        open={deleteDialogOpen}
        title="Delete recipe?"
        titleId="delete-recipe-title"
      />

      {auth.authenticated ? (
        <AddCatalogIngredientDialog
          ingredientName={editingIngredientName}
          onClose={() => setEditingIngredientName(null)}
          open={editingIngredientName != null}
        />
      ) : null}

      <Dialog
        onClose={() => setCookwareDialogOpen(false)}
        open={cookwareDialogOpen}
        title="Cookware"
        titleId="cookware-dialog-title"
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700 dark:text-stone-300">
          {recipe.cookware.map(item => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        onClose={() => setNotesDialogOpen(false)}
        open={notesDialogOpen}
        title="Notes"
        titleId="notes-dialog-title"
      >
        <div className="space-y-3 text-sm text-stone-700 dark:text-stone-300">
          {introNotes.map(note => (
            <p key={note}>{note}</p>
          ))}
        </div>
      </Dialog>

      <SourceDialog
        href={source?.kind === 'file' ? source.href : null}
        onClose={() => setSourceDialogOpen(false)}
        open={sourceDialogOpen}
      />

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className="space-y-6">
          <section className={panelClassName}>
            <h2 className="text-lg font-semibold">Ingredients</h2>
            <div className="mt-2 flex items-center justify-between gap-3 text-sm">
              <ScalePopover
                canEdit={auth.authenticated}
                defaultOptionId={scalePrefs.defaultOptionId}
                onAdd={handleAddScale}
                onDelete={handleDeleteScale}
                onRename={handleRenameScale}
                onSelect={handleSelectScale}
                onToggleDefault={handleToggleScaleDefault}
                options={scalePrefs.options}
                selectedId={selectedScale.id}
                servings={targetServings}
              />
              <UnitSystemToggle
                onChange={system => {
                  setManualUnitSystem(system)
                  setUnitSystem(system)
                }}
                originalUnitSystem={originalUnitSystem}
                value={effectiveUnitSystem}
              />
            </div>
            {recipeQuery.data?.hydration ? (
              <div className="mt-1 text-sm">
                <HydrationPopover
                  canSave={auth.authenticated}
                  hydration={recipe.hydration ?? recipeQuery.data.hydration}
                  onPercentChange={handleHydrationPercentChange}
                  onSaved={() => setLocalHydrationPercent(null)}
                  percent={hydrationPercent}
                  previewError={hydrationPreviewError}
                  savedPercent={savedHydrationPercent ?? hydrationPercent}
                  slug={slug}
                />
              </div>
            ) : null}
            <ul className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
              {recipe.ingredients.map((ingredient, index) => {
                const needsDensity = auth.authenticated && densityGapNames.has(ingredient.name)
                const nameClass = needsDensity
                  ? 'text-amber-800 underline decoration-amber-500/80 decoration-dotted underline-offset-2 dark:text-amber-200'
                  : undefined
                const label = titleCaseIngredient(
                  formatIngredientLabel(ingredient.name, ingredient.note)
                )
                return (
                  <Fragment key={`${ingredient.name}-${index}`}>
                    <span
                      className={`tabular-nums ${
                        needsDensity
                          ? 'text-amber-800 dark:text-amber-200'
                          : 'text-stone-600 dark:text-stone-400'
                      }`}
                    >
                      {formatIngredientListAmount(
                        ingredient,
                        catalog,
                        effectiveUnitSystem,
                        fluidVolumePreferred,
                        preferSmallSpoons
                      )}
                      {ingredient.fixed ? ' fixed' : ''}
                    </span>
                    {auth.authenticated ? (
                      <button
                        className={`cursor-pointer text-left ${nameClass ?? 'text-stone-800 dark:text-stone-200'} ${
                          needsDensity ? '' : 'hover:underline'
                        }`}
                        onClick={() => setEditingIngredientName(ingredient.name)}
                        title={needsDensity ? 'Add density to convert units' : 'Edit ingredient'}
                        type="button"
                      >
                        {label}
                      </button>
                    ) : (
                      <span className={nameClass}>{label}</span>
                    )}
                  </Fragment>
                )
              })}
            </ul>
          </section>

          {hasNotes ? (
            <section className={`hidden lg:block ${panelClassName}`}>
              <h2 className="text-lg font-semibold">Notes</h2>
              <div className="mt-3 space-y-3 text-sm text-stone-700 dark:text-stone-300">
                {introNotes.map(note => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            </section>
          ) : null}

          {hasCookware ? (
            <section className={`hidden lg:block ${panelClassName}`}>
              <h2 className="text-lg font-semibold">Cookware</h2>
              <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-stone-700 dark:text-stone-300">
                {recipe.cookware.map(item => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>

        <div className="space-y-6">
          <section className={panelClassName}>
            <h2 className="text-lg font-semibold">Steps</h2>
            <div className="mt-4 space-y-4">
              {blocks.map((block, index) => {
                if (block.kind === 'section') {
                  return (
                    <h3
                      className="pt-1 text-sm font-bold uppercase tracking-wide text-orange-800 dark:text-orange-300"
                      key={`section-${index}`}
                    >
                      {block.title}
                    </h3>
                  )
                }

                if (block.kind === 'note') {
                  return (
                    <p
                      className="px-1 text-sm italic text-stone-600 dark:text-stone-400"
                      key={`note-${index}`}
                    >
                      {renderCooklangStep(block.text, {
                        catalog,
                        onIngredientClick: auth.authenticated
                          ? setEditingIngredientName
                          : undefined,
                        onTimerClick: handleTimerClick,
                        preferFluidVolume: fluidVolumePreferred,
                        preferSmallSpoons,
                        unitSystem: effectiveUnitSystem,
                      })}
                    </p>
                  )
                }

                const stepIndex = blocks.slice(0, index).filter(item => item.kind === 'step').length
                const completed = completedSteps.has(stepIndex)
                const checkboxId = `step-${stepIndex + 1}-complete`

                return (
                  <div
                    className={`rounded-xl bg-orange-50/80 p-4 ring-1 ring-orange-100/80 transition-[padding] duration-300 ease-out dark:bg-stone-700/45 dark:ring-stone-600/50 ${
                      completed ? 'py-2' : ''
                    }`}
                    key={`step-${index}`}
                  >
                    <label
                      className="flex cursor-pointer items-center gap-3 text-sm font-semibold text-orange-700 dark:text-orange-300"
                      htmlFor={checkboxId}
                    >
                      <input
                        checked={completed}
                        className="h-4 w-4 rounded border-orange-300 text-orange-600 accent-orange-600"
                        id={checkboxId}
                        onChange={() => toggleStepCompletion(stepIndex)}
                        type="checkbox"
                      />
                      <span>Step {stepIndex + 1}</span>
                    </label>
                    <div
                      className={`grid transition-[grid-template-rows] duration-300 ease-out ${
                        completed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p
                          className={`whitespace-pre-line text-stone-800 transition-opacity duration-300 ease-out dark:text-stone-200 ${
                            completed ? 'mt-0 opacity-0' : 'mt-2 opacity-100'
                          }`}
                        >
                          {renderCooklangStep(block.text, {
                            catalog,
                            onIngredientClick: auth.authenticated
                              ? setEditingIngredientName
                              : undefined,
                            onTimerClick: handleTimerClick,
                            preferFluidVolume: fluidVolumePreferred,
                            preferSmallSpoons,
                            unitSystem: effectiveUnitSystem,
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      </div>

      {recipe.tags.length ? (
        <section className={cardClassName}>
          <h2 className="text-lg font-semibold">Tags</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {recipe.tags.map(tag => (
              <span
                className="rounded-full bg-orange-100 px-3 py-1 text-sm text-orange-800 dark:bg-orange-950/60 dark:text-orange-200"
                key={tag}
              >
                {tag}
              </span>
            ))}
          </div>
        </section>
      ) : null}
    </article>
  )

  function toggleStepCompletion(index: number) {
    setCompletedSteps(current => {
      const next = new Set(current)
      if (next.has(index)) {
        next.delete(index)
      } else {
        next.add(index)
      }
      return next
    })
  }

  async function handleShare() {
    if (!recipe) {
      return
    }
    const shareData = { title: recipe.title, url: recipe.public_url }
    if (navigator.share) {
      await navigator.share(shareData)
      return
    }
    await navigator.clipboard.writeText(recipe.public_url)
  }

  async function handleToggleBookmark() {
    if (!recipeQuery.data) {
      return
    }
    await bookmarkMutation.mutateAsync()
  }

  async function handleDelete() {
    if (!recipe) {
      return
    }
    await deleteMutation.mutateAsync()
    setDeleteDialogOpen(false)
  }

  function renderCardActions(tone: 'default' | 'onMedia') {
    return (
      <>
        {hasCookware ? (
          <span className="lg:hidden">
            <IconButton
              aria-label="Cookware"
              icon={<Square3Stack3DIcon aria-hidden="true" className={ICON_CLASS} />}
              onClick={() => setCookwareDialogOpen(true)}
              tone={tone}
              tooltip={{ content: 'Cookware' }}
            />
          </span>
        ) : null}
        {hasNotes ? (
          <span className="lg:hidden">
            <IconButton
              aria-label="Notes"
              icon={<ChatBubbleBottomCenterTextIcon aria-hidden="true" className={ICON_CLASS} />}
              onClick={() => setNotesDialogOpen(true)}
              tone={tone}
              tooltip={{ content: 'Notes' }}
            />
          </span>
        ) : null}
        {source?.kind === 'file' ? (
          <IconButton
            aria-label="Source"
            icon={<DocumentTextIcon aria-hidden="true" className={ICON_CLASS} />}
            onClick={() => setSourceDialogOpen(true)}
            tone={tone}
            tooltip={{ content: 'Source' }}
          />
        ) : null}
        {source?.kind === 'url' ? (
          <IconButton
            aria-label="Source"
            icon={<DocumentTextIcon aria-hidden="true" className={ICON_CLASS} />}
            onClick={() => window.open(source.href, '_blank', 'noopener,noreferrer')}
            tone={tone}
            tooltip={{ content: 'Source' }}
          />
        ) : null}
        <IconButton
          aria-label="Share"
          icon={<ShareIcon aria-hidden="true" className={ICON_CLASS} />}
          onClick={() => void handleShare()}
          tone={tone}
          tooltip={{ content: 'Share' }}
        />
        {auth.authenticated ? (
          <BookmarkButton
            bookmarked={recipeQuery.data?.bookmarked ?? false}
            disabled={bookmarkMutation.isPending}
            iconClassName={ICON_CLASS}
            onToggle={handleToggleBookmark}
            tone={tone}
          />
        ) : null}
      </>
    )
  }
}

interface ScalePopoverProps {
  canEdit: boolean
  defaultOptionId: string | null
  onAdd: (value: number) => void
  onDelete: (optionId: string) => void
  onRename: (optionId: string, label: string) => void
  onSelect: (optionId: string) => void
  onToggleDefault: (optionId: string) => void
  options: ScaleOption[]
  selectedId: string
  servings: number
}

function ScalePopover({
  canEdit,
  defaultOptionId,
  onAdd,
  onDelete,
  onRename,
  onSelect,
  onToggleDefault,
  options,
  selectedId,
  servings,
}: ScalePopoverProps) {
  const [open, setOpen] = useState(false)
  const [customValue, setCustomValue] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftLabel, setDraftLabel] = useState('')
  const selected = options.find(option => option.id === selectedId) ?? options[0]
  const triggerLabel = `${selected?.label ?? '1X'} (Serves ${formatServings(servings)})`

  function closePopover() {
    setOpen(false)
    setEditingId(null)
    setDraftLabel('')
  }

  function startRename(option: ScaleOption) {
    setEditingId(option.id)
    setDraftLabel(option.label)
  }

  function commitRename() {
    if (!editingId) {
      return
    }
    onRename(editingId, draftLabel)
    setEditingId(null)
    setDraftLabel('')
  }

  function handleAddCustom() {
    const parsed = Number(customValue)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return
    }
    onAdd(parsed)
    setCustomValue('')
  }

  return (
    <Popover
      align="left"
      onClose={closePopover}
      open={open}
      trigger={
        <button
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label="Recipe scale and servings"
          aria-live="polite"
          className={SCALE_TRIGGER_CLASS}
          id="servings"
          onClick={() => setOpen(current => !current)}
          type="button"
        >
          {triggerLabel}
          <ChevronDownIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      }
    >
      <div className="min-w-[16rem] py-1" role="listbox">
        {options.map(option => {
          const selectedOption = option.id === selectedId
          const isDefault = option.id === defaultOptionId
          const named = isNamedScaleOption(option)
          const editing = editingId === option.id
          return (
            <div
              className={`flex items-center gap-1 rounded-xl px-1.5 py-0.5 ${
                selectedOption
                  ? 'bg-orange-50 dark:bg-stone-700'
                  : 'hover:bg-orange-50 dark:hover:bg-stone-700'
              }`}
              key={option.id}
            >
              {editing ? (
                <input
                  aria-label="Rename scale"
                  autoFocus
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm text-stone-800 focus:border-orange-400 focus:outline-none dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
                  onBlur={commitRename}
                  onChange={event => setDraftLabel(event.target.value)}
                  onClick={event => event.stopPropagation()}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commitRename()
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setEditingId(null)
                      setDraftLabel('')
                    }
                  }}
                  value={draftLabel}
                />
              ) : (
                <button
                  aria-selected={selectedOption}
                  className={`min-w-0 flex-1 rounded-lg px-1.5 py-1.5 text-left text-sm ${
                    selectedOption
                      ? 'font-semibold text-orange-700 dark:text-orange-300'
                      : 'text-stone-700 dark:text-stone-200'
                  }`}
                  onClick={() => {
                    onSelect(option.id)
                    closePopover()
                  }}
                  role="option"
                  type="button"
                >
                  <span className="inline-flex items-baseline gap-1.5">
                    <span>{option.label}</span>
                    {named ? (
                      <span className="text-xs font-normal text-stone-500 dark:text-stone-400">
                        {formatScaleMultiplier(option.value)}
                      </span>
                    ) : null}
                  </span>
                </button>
              )}
              {canEdit ? (
                <div className="flex shrink-0 items-center">
                  <IconButton
                    aria-label={isDefault ? 'Clear default scale' : 'Set as default scale'}
                    className={SCALE_ROW_BUTTON_CLASS}
                    icon={
                      isDefault ? (
                        <StarIconSolid aria-hidden="true" className={SCALE_ROW_ICON_CLASS} />
                      ) : (
                        <StarIconOutline aria-hidden="true" className={SCALE_ROW_ICON_CLASS} />
                      )
                    }
                    onClick={event => {
                      event.stopPropagation()
                      onToggleDefault(option.id)
                    }}
                    tooltip={{ content: isDefault ? 'Clear default' : 'Set as default' }}
                  />
                  <IconButton
                    aria-label="Rename scale"
                    className={SCALE_ROW_BUTTON_CLASS}
                    icon={<PencilSquareIcon aria-hidden="true" className={SCALE_ROW_ICON_CLASS} />}
                    onClick={event => {
                      event.stopPropagation()
                      startRename(option)
                    }}
                    tooltip={{ content: 'Rename' }}
                  />
                  {!option.builtin ? (
                    <IconButton
                      aria-label="Delete scale"
                      className={SCALE_ROW_BUTTON_CLASS}
                      icon={<TrashIcon aria-hidden="true" className={SCALE_ROW_ICON_CLASS} />}
                      onClick={event => {
                        event.stopPropagation()
                        onDelete(option.id)
                      }}
                      tooltip={{ content: 'Delete' }}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
        {canEdit ? (
          <div className="mt-1 flex items-center gap-2 border-t border-stone-200 px-2 pt-2 dark:border-stone-600">
            <input
              aria-label="Custom scale multiplier"
              className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm tabular-nums text-stone-800 focus:border-orange-400 focus:outline-none dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
              min="0.01"
              onChange={event => setCustomValue(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleAddCustom()
                }
              }}
              placeholder='Custom scale "1.75"'
              step="any"
              type="number"
              value={customValue}
            />
            <button
              className="shrink-0 rounded-full bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={!customValue || Number(customValue) <= 0}
              onClick={handleAddCustom}
              type="button"
            >
              Add
            </button>
          </div>
        ) : null}
      </div>
    </Popover>
  )
}

function descriptionNotes(recipe: { metadata?: Record<string, unknown> }): string[] {
  const notes: string[] = []
  for (const key of ['description', 'introduction'] as const) {
    const value = recipe.metadata?.[key]
    if (typeof value === 'string' && value.trim()) {
      const cleaned = cleanDescriptionText(value)
      if (cleaned) {
        notes.push(cleaned)
      }
    }
  }
  return notes
}

function cleanDescriptionText(value: string) {
  let text = value.trim()
  while (
    text.length >= 2 &&
    (text.startsWith('"') || text.startsWith("'")) &&
    text.endsWith('\\')
  ) {
    text = text.slice(1, -1).trimEnd()
  }
  if (
    text.length >= 2 &&
    text[0] === text[text.length - 1] &&
    (text[0] === '"' || text[0] === "'")
  ) {
    const inner = text.slice(1, -1)
    if (text[0] === "'" || !inner.includes('"')) {
      text = inner.trim()
    }
  }
  if (text.startsWith('"') && text.split('"').length === 2) {
    text = text.slice(1)
  }
  text = text.replace(/\\+$/, '').trim()
  return text
    .replace(/\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})/g, (_, short, long) =>
      String.fromCodePoint(Number.parseInt(short || long, 16))
    )
    .trim()
}

function renderCooklangStep(step: string, options: StepRenderOptions) {
  const lines = step.split('\n')
  if (lines.length === 1) {
    return renderCooklangLine(step, options)
  }
  return lines.map((line, index) => (
    <Fragment key={`${index}-${line}`}>
      {index > 0 ? '\n' : null}
      {renderCooklangLine(line, options)}
    </Fragment>
  ))
}

function renderCooklangLine(line: string, options: StepRenderOptions) {
  const markers: StepMarker[] = []

  for (const token of extractTokens(line)) {
    markers.push({
      index: token.start,
      ingredientName: token.name,
      length: token.end - token.start,
      text: formatIngredientFromToken(token, options),
      type: 'ingredient',
    })
  }

  for (const token of extractCookwareTokens(line)) {
    markers.push({
      index: token.start,
      length: token.end - token.start,
      text: token.name,
      type: 'cookware',
    })
  }

  for (const token of extractTimerTokens(line)) {
    markers.push({
      index: token.start,
      length: token.end - token.start,
      text: formatTimerLabel(token),
      timerAttrs: {
        name: token.name,
        quantity: token.quantity,
        unit: token.unit,
      },
      type: 'timer',
    })
  }

  markers.sort((left, right) => left.index - right.index)

  const rendered: ReactNode[] = []
  let cursor = 0
  let markerIndex = 0

  for (const marker of markers) {
    if (marker.index < cursor) {
      continue
    }
    if (marker.index > cursor) {
      rendered.push(line.slice(cursor, marker.index))
    }
    const className = STEP_MARKER_CLASS[marker.type]
    const canOpenIngredient =
      marker.type === 'ingredient' &&
      Boolean(marker.ingredientName) &&
      options.onIngredientClick != null
    const canStartTimer =
      marker.type === 'timer' &&
      marker.timerAttrs != null &&
      options.onTimerClick != null &&
      timerAttrsToDurationMs(marker.timerAttrs) != null
    rendered.push(
      canOpenIngredient ? (
        <button
          className={`cursor-pointer ${className}`}
          key={`${marker.index}-${markerIndex}`}
          onClick={() => options.onIngredientClick?.(marker.ingredientName as string)}
          title="Edit ingredient"
          type="button"
        >
          {marker.text}
        </button>
      ) : canStartTimer ? (
        <button
          className={`cursor-pointer ${className}`}
          key={`${marker.index}-${markerIndex}`}
          onClick={() => options.onTimerClick?.(marker.timerAttrs as TimerAttrs)}
          title="Start timer"
          type="button"
        >
          {marker.text}
        </button>
      ) : (
        <span className={className} key={`${marker.index}-${markerIndex}`}>
          {marker.text}
        </span>
      )
    )
    cursor = marker.index + marker.length
    markerIndex += 1
  }

  if (cursor < line.length) {
    rendered.push(line.slice(cursor))
  }

  return rendered.length ? rendered : line
}

function formatServings(value: number) {
  if (Number.isInteger(value)) {
    return String(value)
  }
  return String(value)
}

interface ResolvedSource {
  href: string
  kind: 'file' | 'url'
}

function resolveSource(recipe: {
  metadata?: Record<string, unknown>
  original_url?: string | null
  slug?: string
}): ResolvedSource | null {
  const raw = recipe.metadata?.source
  const source = typeof raw === 'string' ? raw.trim() : ''
  if (isRefFile(source)) {
    return { href: resolveRefDisplay(source, recipe.slug), kind: 'file' }
  }
  if (source.startsWith('http://') || source.startsWith('https://')) {
    return { href: source, kind: 'url' }
  }
  const fallback = recipe.original_url?.trim() || ''
  if (!fallback) {
    return null
  }
  if (fallback.startsWith('/api/sources/')) {
    return { href: fallback, kind: 'file' }
  }
  if (fallback.startsWith('http://') || fallback.startsWith('https://')) {
    return { href: fallback, kind: 'url' }
  }
  return { href: fallback, kind: 'file' }
}

function formatIngredientListAmount(
  ingredient: Ingredient,
  catalog: CatalogIngredient[],
  unitSystem: UnitSystem,
  preferFluidVolume: boolean,
  preferSmallSpoons: boolean
) {
  const amount = formatIngredientAmount(
    ingredient.scaled_quantity ?? ingredient.quantity,
    ingredient.unit,
    {
      densityKgM3: densityForName(ingredient.name, catalog),
      preferFluidVolume,
      preferSmallSpoons,
      preferTbsp: prefersTablespoons(ingredient.name, catalog),
      unitSystem,
    }
  )
  return formatDisplayAmount(amount)
}

function formatIngredientFromToken(
  token: ReturnType<typeof extractTokens>[number],
  options: StepRenderOptions
) {
  if (!token.quantity) {
    return formatIngredientLabel(token.name, token.note)
  }
  const display = formatIngredientAmount(token.quantity, token.unit, {
    densityKgM3: densityForName(token.name, options.catalog),
    preferFluidVolume: options.preferFluidVolume,
    preferSmallSpoons: options.preferSmallSpoons,
    preferTbsp: prefersTablespoons(token.name, options.catalog),
    unitSystem: options.unitSystem,
  })
  const formatted = formatDisplayAmount(display)
  if (!formatted) {
    return formatIngredientLabel(token.name, token.note)
  }
  return `${formatted} ${formatIngredientLabel(token.name, token.note)}`
}


