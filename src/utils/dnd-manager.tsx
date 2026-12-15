import {
  type DropTargetMonitor,
  useDrag,
  useDrop,
} from '@nosferatu500/react-dnd'
import React, { type Ref, useCallback, useMemo, useRef } from 'react'
import type { TreeRendererProps } from '../tree-node'
import type { TreeItem, UnknownNodeData } from '../types'
import type { KeyboardDragController } from './keyboard-drag'
import { RowDropContext, useRowDropState } from './row-drop-state'
import { getDepth } from './tree-data-utils'
import { useIsomorphicLayoutEffect } from './use-isomorphic-layout-effect'

type DropTargetProps<TData> = Pick<
  TreeRendererProps<TData>,
  | 'getPrevRow'
  | 'path'
  | 'rowDirection'
  | 'scaffoldBlockPxWidth'
  | 'treeIndex'
  | 'listIndex'
  | 'node'
> & { parentNode?: TreeItem<TData> }

type CanDropArgs<TData> = {
  node: TreeItem<TData>
  prevPath: number[]
  prevParent: TreeItem<TData> | undefined
  prevTreeIndex: number
  nextPath: number[]
  nextParent: TreeItem<TData> | undefined
  nextTreeIndex: number
}

// oxlint-disable-next-line typescript/no-explicit-any
type AnyComponent = React.ComponentType<any>

interface DragItem<TData> {
  node: TreeItem<TData>
  path: number[]
  treeIndex: number
  treeId: string
  parentNode?: TreeItem<TData>
}

interface DropResult<TData> {
  node: TreeItem<TData>
  path: number[]
  treeIndex: number
  treeId: string
  minimumTreeIndex: number
  depth: number
  parentNode?: TreeItem<TData>
}

/**
 * What `end` can tell the tree about a drag that has just finished.
 *
 * `end` fires when the *drag* ends, which for an asynchronous drop is before the
 * drop has settled — and `getDropResult()` reads `null` for that whole window.
 * A cancelled drag reads `null` too, so the result alone cannot tell them apart.
 * `didDrop()` can, which is why the phase travels alongside the result.
 */
export interface EndDragPhase {
  /** A drop target took the item, whether or not its result is readable yet. */
  dropped: boolean
  /** The drop returned a promise and is still in flight. */
  settling: boolean
}

/**
 * Everything the wrapped components need from the tree, read at event time.
 *
 * These arrive behind a stable getter rather than as direct arguments so that
 * `wrapSource`, `wrapTarget` and `wrapPlaceholder` can be memoized on nothing
 * but the renderer, the tree id and the dnd type. Passing the callbacks
 * directly would mint a new component *type* whenever any of them changed
 * identity — and React reconciles by type, so every row, and every registered
 * drop target with it, would be unmounted and remounted on each parent render.
 */
export interface TreeDndHandlers<TData = UnknownNodeData> {
  canNodeHaveChildren: (node: TreeItem<TData>) => boolean
  canDrop?: (args: CanDropArgs<TData>) => boolean
  maxDepth?: number
  /** Supplies the horizontal intent a keyboard drag has no pointer for. */
  keyboard: KeyboardDragController
  startDrag: (item: { path: number[] }) => void
  endDrag: (dropResult: DropResult<TData> | null, phase: EndDragPhase) => void
  /**
   * Commits the drop, and returns a promise only when the tree has something to
   * wait for — a consumer `onDrop` that returned one. Staying synchronous
   * otherwise is deliberate: it is what keeps `getDropResult()` readable inside
   * `end`, which the cross-tree bookkeeping depends on.
   *
   * `signal` aborts when the drop can no longer affect anything, which today
   * means a new drag has taken the drop-result slot.
   */
  drop: (
    dropResult: DropResult<TData>,
    signal: AbortSignal
  ) => Promise<void> | void
  dragHover: (args: {
    node: TreeItem<TData>
    path: number[]
    minimumTreeIndex: number
    depth: number
  }) => void
}

export type GetTreeDndHandlers<TData = UnknownNodeData> =
  () => TreeDndHandlers<TData>

/*
 * ---------------------------------------------------------------------------
 * Why all three wrapped components carry `'use no memo'`
 * ---------------------------------------------------------------------------
 *
 * The React Compiler *outlines* callbacks it believes are constant, moving them
 * to module scope as `_temp1`, `_temp2`, … Its capture analysis misses variables
 * belonging to an enclosing factory: each component here is created by
 * `wrapSource` / `wrapPlaceholder` / `wrapTarget` and closes over their
 * parameters (`dndType`, `treeId`, `getHandlers`), which are neither module
 * scope nor component scope.
 *
 * Compiled, the placeholder's `useDrop` spec came out as:
 *
 *   function _temp5() { return { accept: dndType, … } }   // dndType unbound
 *
 * so rendering an *empty* tree threw `ReferenceError: dndType is not defined`,
 * and the drag-end and placeholder-drop callbacks were broken the same way.
 * This shipped in 6.0.0 and was reported by a consumer.
 *
 * It could not be caught here: the suite runs against `src/`, so nothing
 * exercised compiler output. `npm run test:build` now renders the built bundle,
 * including the empty-tree path.
 *
 * These are thin wrappers around `useDrag`/`useDrop` — the memoization that
 * matters is in the row renderers and `tree-data-utils`, both still compiled.
 * Remove the directives only against a passing `test:build`.
 */

/**
 * Points one ref, function or object, at `handle`. A plain function rather
 * than code inside the hook, so writing `current` is not a hook mutating its
 * argument as far as the React Compiler can tell.
 */
const setRef = <T,>(ref: Ref<T> | undefined, handle: T | null): void => {
  if (!ref) return
  if (typeof ref === 'function') {
    ref(handle)
  } else {
    ref.current = handle
  }
}

/**
 * Merges two refs, function or object, into one callback ref. Exactly two, so
 * the dependency list is a literal the React Compiler can check; it is stable
 * for as long as both refs are.
 */
function useCombinedRefs<T>(
  first: Ref<T> | undefined,
  second: Ref<T> | undefined
) {
  return useCallback(
    (handle: T | null) => {
      setRef(first, handle)
      setRef(second, handle)
      // React 19 calls this cleanup on detach instead of the ref with null.
      return () => {
        setRef(first, null)
        setRef(second, null)
      }
    },
    [first, second]
  )
}

export const wrapSource = <TData = UnknownNodeData,>(
  Component: AnyComponent,
  dndType: string,
  getHandlers: GetTreeDndHandlers<TData>
): AnyComponent => {
  // oxlint-disable-next-line typescript/no-explicit-any
  const DraggableSource: React.FC<any> = (props) => {
    'use no memo'
    // Keeps the drag callbacks free of per-render props without re-running
    // useDrag: a layout effect lands before any pointer event can fire.
    const propsRef = useRef(props)
    useIsomorphicLayoutEffect(() => {
      propsRef.current = props
    })

    // The row's drop state, from the target that wraps this row. Read here
    // rather than injected by the row renderer, which a consumer may replace.
    const { isOver, canDrop, draggedNode } = useRowDropState()

    const [{ isDragging, isSettling }, drag, preview] = useDrag<
      DragItem<TData>,
      DropResult<TData>,
      { isDragging: boolean; isSettling: boolean }
    >(
      () => ({
        type: dndType,
        item: () => {
          const currentProps = propsRef.current
          getHandlers().startDrag(currentProps)
          return {
            node: currentProps.node,
            parentNode: currentProps.parentNode,
            path: currentProps.path,
            treeIndex: currentProps.treeIndex,
            treeId: currentProps.treeId,
          }
        },
        end: (_item, monitor) => {
          // The result is `null` for the whole settling window, which reads
          // exactly like a cancelled drag — and `endDrag` unwinds the move when
          // it sees one. `didDrop()` is the discriminator, so it goes along.
          getHandlers().endDrag(monitor.getDropResult(), {
            dropped: monitor.didDrop(),
            settling: monitor.isSettling(),
          })
        },
        collect: (monitor) => ({
          isDragging: monitor.isDragging(),
          // Read from the source rather than the target that took the drop. A
          // row here is its own drop target, and committing the move re-renders
          // it at the new position — so the target is gone before the settle
          // finishes, while the source travels with the node. The fork's own
          // monitor docs say to read it from the source in exactly this case.
          isSettling: monitor.isSettling(),
        }),
      }),
      [dndType, getHandlers]
    )

    return (
      <Component
        {...props}
        connectDragSource={drag}
        connectDragPreview={preview}
        isDragging={isDragging}
        isSettling={isSettling}
        didDrop={false}
        isOver={isOver}
        canDrop={canDrop}
        draggedNode={draggedNode}
      />
    )
  }
  return DraggableSource
}

/**
 * Hands dnd-core the promise that opens a settling phase, without losing the
 * drop result.
 *
 * A synchronous commit returns the result exactly as it always did, so a tree
 * with no async `onDrop` keeps `getDropResult()` readable inside `end` — which
 * is what the cross-tree copy-or-remove bookkeeping there reads. Only a tree
 * that really has something to wait for returns a promise, and it resolves to
 * the same result so the drop result is readable again once the settle finishes.
 */
const settleWith = <TData,>(
  pending: Promise<void> | void,
  result: DropResult<TData>
): DropResult<TData> | Promise<DropResult<TData>> => {
  if (!pending) return result
  // An async IIFE rather than `async` on the function itself: that would return
  // a promise from the synchronous branch too, which is the branch that has to
  // keep `getDropResult()` readable inside `end`.
  return (async () => {
    await pending
    return result
  })()
}

export const wrapPlaceholder = <TData = UnknownNodeData,>(
  Component: AnyComponent,
  treeId: string,
  dndType: string,
  getHandlers: GetTreeDndHandlers<TData>
): AnyComponent => {
  // oxlint-disable-next-line typescript/no-explicit-any
  const DroppablePlaceholder: React.FC<any> = (props) => {
    'use no memo'
    const [{ isOver, canDrop }, dropRef] = useDrop<
      DragItem<TData>,
      DropResult<TData>,
      { isOver: boolean; canDrop: boolean }
    >(
      () => ({
        accept: dndType,
        drop: (item, _monitor, signal) => {
          const { node, path, treeIndex } = item
          const result: DropResult<TData> = {
            node,
            path,
            treeIndex,
            treeId,
            minimumTreeIndex: 0,
            depth: 0,
          }
          return settleWith(getHandlers().drop(result, signal), result)
        },
        collect: (monitor) => ({
          isOver: monitor.isOver(),
          canDrop: monitor.canDrop(),
        }),
      }),
      [dndType, treeId, getHandlers]
    )

    return (
      <Component
        {...props}
        connectDropTarget={dropRef}
        isOver={isOver}
        canDrop={canDrop}
      />
    )
  }
  return DroppablePlaceholder
}

/*
 * `item` is threaded through rather than read back off the monitor.
 * `monitor.getItem()` is typed `T | null` — it really is null before a drag
 * opens — while the `item` argument these callbacks receive is non-null for the
 * whole of `drop` / `hover` / `canDrop`. Passing it explicitly is what the
 * fork's migration notes recommend, and it removes the null checks entirely.
 */
const getBlocksOffset = <TData,>(
  dropTargetProps: DropTargetProps<TData>,
  item: DragItem<TData>,
  monitor: DropTargetMonitor<DragItem<TData>, DropResult<TData>>,
  treeId: string,
  componentRef: React.RefObject<HTMLElement | null>,
  keyboard: KeyboardDragController
): { blocksOffset: number; dragSourceInitialDepth: number } => {
  const dragSourceInitialDepth = (item.path || []).length

  // A keyboard drag reports a client offset too — the centre of the hovered row
  // — so the pointer maths below would read the width of a row as several
  // blocks of nesting. Its horizontal intent comes from the arrow keys instead.
  if (keyboard.isDragging()) {
    return { blocksOffset: keyboard.blocksOffset(), dragSourceInitialDepth }
  }

  if (item.treeId === treeId) {
    const direction = dropTargetProps.rowDirection === 'rtl' ? -1 : 1
    const diff = monitor.getDifferenceFromInitialOffset()
    const x = diff ? diff.x : 0
    return {
      blocksOffset: Math.round(
        (direction * x) / dropTargetProps.scaffoldBlockPxWidth
      ),
      dragSourceInitialDepth,
    }
  }

  if (componentRef.current) {
    const relativePosition = componentRef.current.getBoundingClientRect()
    const clientOffset = monitor.getSourceClientOffset()
    const leftShift = clientOffset ? clientOffset.x - relativePosition.left : 0
    return {
      blocksOffset: Math.round(
        leftShift / dropTargetProps.scaffoldBlockPxWidth
      ),
      dragSourceInitialDepth: 0,
    }
  }

  return {
    blocksOffset: dropTargetProps.path.length,
    dragSourceInitialDepth: 0,
  }
}

const getTargetDepth = <TData,>(
  dropTargetProps: DropTargetProps<TData>,
  item: DragItem<TData>,
  monitor: DropTargetMonitor<DragItem<TData>, DropResult<TData>>,
  componentRef: React.RefObject<HTMLElement | null>,
  canNodeHaveChildren: (node: TreeItem<TData>) => boolean,
  treeId: string,
  keyboard: KeyboardDragController,
  maxDepth?: number
) => {
  let dropTargetDepth = 0

  const rowAbove = dropTargetProps.getPrevRow()
  if (rowAbove) {
    const { node } = rowAbove
    let { path } = rowAbove
    if (!canNodeHaveChildren(node)) {
      path = path.toSpliced(-1)
    }
    dropTargetDepth = Math.min(path.length, dropTargetProps.path.length)
  }

  const { blocksOffset, dragSourceInitialDepth } = getBlocksOffset(
    dropTargetProps,
    item,
    monitor,
    treeId,
    componentRef,
    keyboard
  )

  let targetDepth = Math.min(
    dropTargetDepth,
    Math.max(0, dragSourceInitialDepth + blocksOffset - 1)
  )

  if (maxDepth !== undefined) {
    const draggedChildDepth = getDepth(item.node)
    targetDepth = Math.max(
      0,
      Math.min(targetDepth, maxDepth - draggedChildDepth - 1)
    )
  }

  return targetDepth
}

const canDrop = <TData,>(
  dropTargetProps: DropTargetProps<TData>,
  item: DragItem<TData>,
  monitor: DropTargetMonitor<DragItem<TData>, DropResult<TData>>,
  treeRefCanDrop: ((args: CanDropArgs<TData>) => boolean) | undefined,
  keyboard: KeyboardDragController
) => {
  // Under a pointer, only the row beneath the cursor is a candidate, and this
  // keeps `canDrop` in collected props meaning "here". A keyboard drag has no
  // cursor: the backend asks every target whether it accepts the item *before*
  // hovering anything, to decide where to hover first. Answering "not over, so
  // no" to all of them reports the tree as having no drop targets at all and
  // unwinds the drag immediately.
  if (!keyboard.isDragging() && !monitor.isOver()) {
    return false
  }
  const rowAbove = dropTargetProps.getPrevRow()
  const abovePath = rowAbove ? rowAbove.path : []
  // Optional rather than an empty-object fallback, which only typechecked while
  // every node had an index signature. Behaviour is identical: a missing node has
  // no `children` either way.
  const aboveNode = rowAbove?.node

  const targetDepth = dropTargetProps.path.length - 1

  if (
    targetDepth >= abovePath.length &&
    typeof aboveNode?.children === 'function'
  ) {
    return false
  }

  if (typeof treeRefCanDrop === 'function') {
    return treeRefCanDrop({
      node: item.node,
      prevPath: item.path,
      prevParent: item.parentNode,
      prevTreeIndex: item.treeIndex,
      nextPath: dropTargetProps.path,
      nextParent: dropTargetProps.parentNode,
      nextTreeIndex: dropTargetProps.treeIndex,
    })
  }
  return true
}

/** Everything one row's hover needs, gathered so the work can live at module scope. */
interface HoverContext<TData> {
  propsRef: React.RefObject<DropTargetProps<TData> & { listIndex: number }>
  item: DragItem<TData>
  monitor: DropTargetMonitor<DragItem<TData>, DropResult<TData>>
  nodeRef: React.RefObject<HTMLElement | null>
  treeId: string
  getHandlers: GetTreeDndHandlers<TData>
}

/**
 * Tells the tree where the dragged node would land right now.
 *
 * `force` skips the redraw guard, which exists to drop the stream of identical
 * `dragover` events a pointer produces. An arrow key changing the depth replays
 * the same hover on the same row, which the guard would dismiss as a no-op —
 * `dragHover` still ignores genuine repeats of the same depth and position.
 */
const performHover = <TData,>(
  context: HoverContext<TData>,
  force: boolean
): void => {
  const { propsRef, item, monitor, nodeRef, treeId, getHandlers } = context
  const currentProps = propsRef.current
  const { canNodeHaveChildren, maxDepth, keyboard, dragHover } = getHandlers()
  const targetDepth = getTargetDepth(
    currentProps,
    item,
    monitor,
    nodeRef,
    canNodeHaveChildren,
    treeId,
    keyboard,
    maxDepth
  )
  if (keyboard.isDragging()) {
    // Ahead of the redraw guard on purpose: this records what depth the rows
    // around the insertion point actually allowed, which is true whether or not
    // anything needs redrawing. Recording it only on redraw left the first arrow
    // key with no previous depth to compare against, so a request that was
    // refused outright was announced as though it had worked.
    keyboard.syncToDepth(targetDepth, (item.path || []).length)
  }

  const draggedNode = item.node
  const needsRedraw =
    currentProps.node !== draggedNode ||
    targetDepth !== currentProps.path.length - 1

  if (!force && !needsRedraw) {
    return
  }

  dragHover({
    node: draggedNode,
    path: item.path,
    minimumTreeIndex: currentProps.listIndex,
    depth: targetDepth,
  })
}

/** The closure an arrow key calls to re-run this row's hover at a new depth. */
const replayHover =
  <TData,>(context: HoverContext<TData>) =>
  (): void =>
    performHover(context, true)

export const wrapTarget = <TData = UnknownNodeData,>(
  Component: AnyComponent,
  treeId: string,
  dndType: string,
  getHandlers: GetTreeDndHandlers<TData>
): AnyComponent => {
  // oxlint-disable-next-line typescript/no-explicit-any
  const DroppableTarget: React.FC<any> = (props) => {
    'use no memo'
    const nodeRef = useRef<HTMLElement>(null)

    // The hover handler runs on every mousemove, so it must never close over
    // stale row props. A layout effect refreshes them before any pointer event.
    const propsRef = useRef(props)
    useIsomorphicLayoutEffect(() => {
      propsRef.current = props
    })

    const [{ isOver, canDrop: isCanDrop }, dropConnector] = useDrop<
      DragItem<TData>,
      DropResult<TData>,
      { isOver: boolean; canDrop: boolean }
    >(
      () => ({
        accept: dndType,
        drop: (item, monitor, signal) => {
          const currentProps = propsRef.current
          const { canNodeHaveChildren, maxDepth, keyboard, drop } =
            getHandlers()
          const result: DropResult<TData> = {
            node: item.node,
            path: item.path,
            treeIndex: item.treeIndex,
            treeId,
            minimumTreeIndex: currentProps.treeIndex,
            depth: getTargetDepth(
              currentProps,
              item,
              monitor,
              nodeRef,
              canNodeHaveChildren,
              treeId,
              keyboard,
              maxDepth
            ),
          }
          return settleWith(drop(result, signal), result)
        },
        hover: (item, monitor) => {
          const context: HoverContext<TData> = {
            propsRef,
            item,
            monitor,
            nodeRef,
            treeId,
            getHandlers,
          }
          // Whichever row is hovered owns the replay, so a depth change always
          // re-runs against the row the item would actually land next to.
          getHandlers().keyboard.setReplayHover(replayHover(context))
          performHover(context, false)
        },
        canDrop: (item, monitor) => {
          const { canDrop: treeCanDrop, keyboard } = getHandlers()
          return canDrop(propsRef.current, item, monitor, treeCanDrop, keyboard)
        },
        collect: (monitor) => ({
          isOver: monitor.isOver(),
          canDrop: monitor.canDrop(),
        }),
      }),
      [dndType, treeId, getHandlers]
    )

    const combinedRef = useCombinedRefs(dropConnector, nodeRef)

    /*
     * Carries the drop state past the row renderer to the content renderer.
     *
     * `Component` here may be a consumer's own `treeNodeRenderer`, so the values
     * cannot be handed down as props without that renderer agreeing to forward
     * them — which is what the old `cloneElement` in `tree-node.tsx` was for.
     * Providing from outside it makes forwarding nobody's job.
     *
     * `draggedNode` comes off props rather than the monitor so this keeps
     * behaving exactly as the `cloneElement` did, including that nothing
     * currently supplies it. See the note in `tree-node.tsx`.
     */
    const dropState = useMemo(
      () => ({
        isOver,
        canDrop: isCanDrop,
        draggedNode: props.draggedNode,
      }),
      [isOver, isCanDrop, props.draggedNode]
    )

    return (
      <RowDropContext.Provider value={dropState}>
        <Component
          {...props}
          connectDropTarget={combinedRef}
          isOver={isOver}
          canDrop={isCanDrop}
        />
      </RowDropContext.Provider>
    )
  }
  return DroppableTarget
}
