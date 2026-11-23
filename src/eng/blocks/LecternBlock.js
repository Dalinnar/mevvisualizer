// Port of LecternBlock and LecternBlockEntity (26.3).
//
// A lectern holds one book (a writable or written book; the lectern_books item
// tag). Comparators read floor(page / (pages - 1) * 14) + 1 (15 for a book with
// one page or none). Turning the page powers the lectern for 2 ticks: 15 out of
// every side as a weak signal, and strongly into the block below it.
//
// The lectern is not a Container to hoppers: its book is only reached
// through the lectern screen (LecternMenu: previous / next page, take the book),
// which the viewer offers as a small dialog.

import { Block } from './Block.js';
import { BlockEntity } from '../blockentity/BlockEntity.js';
import { ItemStack } from '../item/ItemStack.js';
import { ItemEntity } from '../entity/ItemEntity.js';
import { UP } from '../core/Direction.js';

const PAGE_CHANGE_IMPULSE_TICKS = 2;
/** #minecraft:lectern_books (data/minecraft/tags/item/lectern_books.json) */
export const LECTERN_BOOKS = new Set(['minecraft:written_book', 'minecraft:writable_book']);

const WRITABLE = 'minecraft:writable_book_content';
const WRITTEN = 'minecraft:written_book_content';

/**
 * The book's content component, or null: the explicit one, else the item's
 * default (a book and quill always has writable_book_content, empty by default;
 * a written book has no default content).
 */
function bookContent(stack, key) {
  if (stack.isEmpty()) return null;
  const c = stack.components?.[key];
  if (c != null) return c;
  if (key === WRITABLE && stack.item.name === 'minecraft:writable_book') return {};
  return null;
}

/** LecternBlockEntity.getPageCount */
export function getPageCount(book) {
  const written = bookContent(book, WRITTEN);
  if (written) return Array.isArray(written.pages) ? written.pages.length : 0;
  const writable = bookContent(book, WRITABLE);
  return writable && Array.isArray(writable.pages) ? writable.pages.length : 0;
}

/** Mth.clamp(int): Math.min(Math.max(value, min), max), so a book with no pages gets page -1. */
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

export class LecternBlockEntity extends BlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'LecternBlock');
    this.book = ItemStack.EMPTY;
    this.page = 0;
    this.pageCount = 0;
  }

  getBook() { return this.book; }

  hasBook() { return bookContent(this.book, WRITABLE) !== null || bookContent(this.book, WRITTEN) !== null; }

  /** BlockEntity.setChanged: comparators next to the lectern re-read it. */
  setChanged() {
    const level = this.level;
    if (level && !level.registry.isAir(this.blockState)) level.updateNeighbourForOutputSignal(this.pos, level.blockOf(this.blockState));
  }

  setBook(book) {
    this.book = book;
    this.page = 0;
    this.pageCount = getPageCount(this.book);
    this.setChanged();
  }

  onBookItemRemove() {
    this.page = 0;
    this.pageCount = 0;
    LecternBlock.resetBookState(this.level, this.pos, this.blockState, false);
  }

  /** bookAccess.removeItemNoUpdate(0) (LecternMenu "take book"). */
  removeBook() {
    const prev = this.book;
    this.book = ItemStack.EMPTY;
    this.onBookItemRemove();
    return prev;
  }

  /** dataAccess.set(DATA_PAGE): a page change pulses the lectern. */
  setPage(page) {
    const newPage = clamp(page, 0, this.pageCount - 1);
    if (newPage !== this.page) {
      this.page = newPage;
      this.setChanged();
      LecternBlock.signalPageChange(this.level, this.pos, this.blockState);
    }
  }

  getPage() { return this.page; }

  getRedstoneSignal() {
    const pageProgress = this.pageCount > 1 ? Math.fround(this.getPage() / Math.fround(this.pageCount - 1)) : 1;
    return Math.floor(Math.fround(pageProgress * 14)) + (this.hasBook() ? 1 : 0);
  }

  load(nbt) {
    this.book = nbt.Book ? ItemStack.fromNbt(this.level.registry, nbt.Book) : ItemStack.EMPTY;
    this.pageCount = getPageCount(this.book);
    this.page = clamp(Number(nbt.Page ?? 0), 0, this.pageCount - 1);
  }

  save() { return this.book.isEmpty() ? {} : { Book: this.book.toNbt(), Page: this.page }; }

  /** The book falls out over the front edge of the lectern. */
  preRemoveSideEffects(pos, state) {
    const level = this.level;
    if (!level || !level.blockOf(state).get(state, 'has_book')) return;
    const direction = level.blockOf(state).get(state, 'facing');
    const xo = Math.fround(0.25 * direction.dx), zo = Math.fround(0.25 * direction.dz);
    const entity = new ItemEntity(level, pos.x + 0.5 + xo, pos.y + 1, pos.z + 0.5 + zo, this.getBook().copy());
    entity.setDefaultPickUpDelay();
    level.addFreshEntity(entity);
  }
}

export class LecternBlock extends Block {
  newBlockEntity(pos, state) { return new LecternBlockEntity(pos, state); }

  /** tryPlaceBook: only on a lectern without a book. */
  static tryPlaceBook(level, pos, state, item) {
    const block = level.blockOf(state);
    if (block.get(state, 'has_book')) return false;
    const be = level.getBlockEntity(pos);
    if (be instanceof LecternBlockEntity) {
      be.setBook(item.split(1));
      LecternBlock.resetBookState(level, pos, state, true);
    }
    return true;
  }

  static resetBookState(level, pos, state, hasBook) {
    const block = level.blockOf(state);
    const newState = block.with(block.with(state, 'powered', false), 'has_book', hasBook);
    level.setBlockAndUpdate(pos, newState);
    LecternBlock.updateBelow(level, pos, state);
  }

  static signalPageChange(level, pos, state) {
    LecternBlock.changePowered(level, pos, state, true);
    level.scheduleTick(pos, level.blockOf(state), PAGE_CHANGE_IMPULSE_TICKS);
  }

  static changePowered(level, pos, state, isPowered) {
    level.setBlockAndUpdate(pos, level.blockOf(state).with(state, 'powered', isPowered));
    LecternBlock.updateBelow(level, pos, state);
  }

  static updateBelow(level, pos, state) {
    level.updateNeighborsAt(pos.below(), level.blockOf(state));
  }

  tick(state, level, pos) { LecternBlock.changePowered(level, pos, state, false); }

  affectNeighborsAfterRemoval(state, level, pos) {
    if (this.get(state, 'powered')) LecternBlock.updateBelow(level, pos, state);
  }

  isSignalSource() { return true; }
  ownSignal(state) { return this.get(state, 'powered') ? 15 : 0; }
  getDirectSignal(state, level, pos, direction) { return direction === UP && this.get(state, 'powered') ? 15 : 0; }

  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) {
    if (!this.get(state, 'has_book')) return 0;
    const be = level.getBlockEntity(pos);
    return be instanceof LecternBlockEntity ? be.getRedstoneSignal() : 0;
  }

  /** useWithoutItem: with a book the lectern screen opens (the viewer's lectern dialog); without one it still consumes the click. */
  useWithoutItem() { return true; }

  /** useItemOn: a book goes onto an empty lectern; anything else falls through to useWithoutItem. */
  useItemOn(itemStack, state, level, pos) {
    if (this.get(state, 'has_book')) return false; // TRY_WITH_EMPTY_HAND
    if (LECTERN_BOOKS.has(itemStack.item?.name)) return LecternBlock.tryPlaceBook(level, pos, state, itemStack);
    return false;
  }
}
