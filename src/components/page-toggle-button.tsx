import './page-toggle-button.css';
import gnuIcon from '../assets/heckert-gnu.webp';
import { useDataset } from '../dataset/context.tsx';
import { iconStyle } from './icon.tsx';
import type { State } from '../ts.ts';
import type { UrlState } from '../boot/url-handler.tsx';

type Page = 'fa' | 'rb' | 'kd' | 'rd' | 'lr';

const pages: {
  [K in Page]: { title: string; initial: NonNullable<UrlState[K]>; icon: string[] | string };
} = {
  fa: {
    title: 'Plan from air',
    initial: true,
    icon: ['fluid:angels-gas-compressed-air', 'fluid:water'],
  },
  rb: { title: 'Show rail blueprint', initial: [3, 2], icon: ['item:rail'] },
  kd: { title: 'Design kernel', initial: {}, icon: gnuIcon },
  rd: { title: 'Debug routing', initial: {}, icon: ['item:underground-belt'] },
  lr: { title: 'Debug belt lane routing', initial: {}, icon: ['item:splitter'] },
};

/** Opens a standalone page, or returns to the planner if it is already open. */
export function PageToggleButton({ uss, page }: { uss: State<UrlState>; page: Page }) {
  const [us, setUs] = uss;
  const { iconMap } = useDataset();
  const { title, initial, icon } = pages[page];

  return (
    <button
      class="page-toggle-button"
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={!!us[page]}
      onClick={() =>
        setUs((prev) => ({
          ...prev,
          fa: undefined,
          rb: undefined,
          kd: undefined,
          rd: undefined,
          lr: undefined,
          [page]: prev[page] ? undefined : initial,
        }))
      }
    >
      {typeof icon === 'string' ? (
        <img class="page-toggle-button-image" src={icon} alt="" />
      ) : (
        <span class="page-toggle-button-icon" aria-hidden="true">
          <span style={iconStyle(iconMap, ...icon)} />
        </span>
      )}
    </button>
  );
}
