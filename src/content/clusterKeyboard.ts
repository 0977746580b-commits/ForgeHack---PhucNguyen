import {
  ALL_CLUSTERS,
  EXTRA_CLUSTERS,
  KEY_CLUSTERS,
  predictFromClusters,
  type KeyCluster,
} from '../shared/dictionary';
import { t, type UiLanguage } from '../shared/i18n';

export interface KeyboardKeyOption {
  id: string;
  label: string;
  sublabel?: string;
  kind:
    | 'back'
    | 'drill_back'
    | 'suggestion'
    | 'cluster'
    | 'char'
    | 'space'
    | 'backspace'
    | 'submit';
  payload?: string;
}

export class ClusterKeyboardState {
  public text = '';
  public clusterBuffer: string[] = [];
  public activeCluster: KeyCluster | null = null;
  public targetNudgeId = '';
  public targetLabel = '';
  public isSearchBox = false;
  public customSubmitLabel?: string;

  open(
    nudgeId: string,
    label: string,
    initialValue: string,
    isSearchBox: boolean,
    customSubmitLabel?: string
  ): void {
    this.targetNudgeId = nudgeId;
    this.targetLabel = label;
    this.text = initialValue;
    this.clusterBuffer = [];
    this.activeCluster = null;
    this.isSearchBox = isSearchBox;
    this.customSubmitLabel = customSubmitLabel;
  }

  reset(): void {
    this.text = '';
    this.clusterBuffer = [];
    this.activeCluster = null;
    this.targetNudgeId = '';
    this.targetLabel = '';
    this.isSearchBox = false;
    this.customSubmitLabel = undefined;
  }

  getSuggestions(limit = 4): string[] {
    return predictFromClusters(this.clusterBuffer, this.text, limit);
  }

  getOptions(uiLang: UiLanguage = 'en'): KeyboardKeyOption[] {
    if (this.activeCluster) {
      const options: KeyboardKeyOption[] = [
        {
          id: 'kb-drill-back',
          label: t(
            uiLang,
            `← Back to keyboard (${this.activeCluster.label})`,
            `← Quay lại bàn phím (${this.activeCluster.label})`
          ),
          kind: 'drill_back',
        },
      ];

      for (const ch of this.activeCluster.chars) {
        options.push({
          id: `kb-ch-${ch}`,
          label: ch.toUpperCase(),
          sublabel: t(uiLang, `Type "${ch}"`, `Nhập "${ch}"`),
          kind: 'char',
          payload: ch,
        });
      }

      const drillSug = this.getSuggestions(2);
      for (let i = 0; i < drillSug.length; i++) {
        options.push({
          id: `kb-sug-${i}`,
          label: `✨ ${drillSug[i]}`,
          sublabel: t(uiLang, 'Quick pick (1 tap)', 'Gợi ý nhanh (1 chạm)'),
          kind: 'suggestion',
          payload: drillSug[i],
        });
      }

      options.push({
        id: 'kb-backspace',
        label: t(uiLang, '⌫ Delete', '⌫ Xóa'),
        kind: 'backspace',
      });

      options.push({
        id: 'kb-submit',
        label:
          this.customSubmitLabel ??
          (this.isSearchBox
            ? t(uiLang, '🔍 Done & Search', '🔍 Hoàn tất & Tìm kiếm')
            : t(uiLang, '✅ Save text', '✅ Lưu nội dung')),
        kind: 'submit',
      });

      return options;
    }

    const options: KeyboardKeyOption[] = [
      { id: 'kb-back', label: t(uiLang, '← Back (Discard)', '← Quay lại (Không lưu)'), kind: 'back' },
    ];

    const suggestions = this.getSuggestions(4);
    for (let i = 0; i < suggestions.length; i++) {
      options.push({
        id: `kb-sug-${i}`,
        label: `✨ ${suggestions[i]}`,
        sublabel: t(uiLang, 'Smart pick (1 tap)', 'Gợi ý thông minh (1 chạm)'),
        kind: 'suggestion',
        payload: suggestions[i],
      });
    }

    for (const c of KEY_CLUSTERS) {
      options.push({
        id: `kb-${c.id}`,
        label: c.label,
        sublabel: t(uiLang, 'Pick letters', 'Mở chọn từng chữ'),
        kind: 'cluster',
        payload: c.id,
      });
    }

    for (const c of EXTRA_CLUSTERS) {
      options.push({
        id: `kb-${c.id}`,
        label: c.label,
        sublabel:
          c.id === 'sym'
            ? t(uiLang, 'Symbols', 'Ký tự đặc biệt')
            : t(uiLang, 'Numbers', 'Chữ số'),
        kind: 'cluster',
        payload: c.id,
      });
    }

    options.push({
      id: 'kb-submit',
      label:
        this.customSubmitLabel ??
        (this.isSearchBox
          ? t(uiLang, '🔍 Done & Search', '🔍 Hoàn tất & Tìm kiếm')
          : t(uiLang, '✅ Save text', '✅ Lưu nội dung')),
      sublabel: 'Smart Focus Jump',
      kind: 'submit',
    });

    options.push({
      id: 'kb-backspace',
      label: t(uiLang, '⌫ Delete', '⌫ Xóa'),
      kind: 'backspace',
    });

    options.push({
      id: 'kb-space',
      label: t(uiLang, '␣ Space', '␣ Khoảng trắng'),
      kind: 'space',
    });

    return options;
  }

  private resolvePendingClusterBuffer(): void {
    if (this.clusterBuffer.length === 0) return;
    const top = this.getSuggestions(1)[0];
    if (top) {
      this.text = top;
    } else {
      let fallback = '';
      for (const id of this.clusterBuffer) {
        const cluster = ALL_CLUSTERS.find((c) => c.id === id);
        if (cluster) fallback += cluster.chars[0];
      }
      this.text += fallback;
    }
    this.clusterBuffer = [];
  }

  applyOption(opt: KeyboardKeyOption): 'continue' | 'submit' | 'cancel' {
    switch (opt.kind) {
      case 'back':
        this.activeCluster = null;
        return 'cancel';
      case 'drill_back':
        this.activeCluster = null;
        return 'continue';
      case 'suggestion':
        if (opt.payload) {
          this.text = opt.payload;
          this.clusterBuffer = [];
          this.activeCluster = null;
        }
        return 'continue';
      case 'cluster':
        if (opt.payload) {
          const cluster = ALL_CLUSTERS.find((c) => c.id === opt.payload);
          if (cluster) {
            if (KEY_CLUSTERS.some((k) => k.id === cluster.id)) {
              this.clusterBuffer.push(cluster.id);
            } else {
              // Digit / symbol entry resolves any earlier letter buffer first
              this.resolvePendingClusterBuffer();
            }
            this.activeCluster = cluster;
          }
        }
        return 'continue';
      case 'char':
        if (opt.payload) {
          // If this drill-down added a letter cluster to buffer, pop that trailing slot
          // because the user picked an exact character instead of leaving it ambiguous
          if (this.activeCluster && KEY_CLUSTERS.some((k) => k.id === this.activeCluster?.id)) {
            this.clusterBuffer.pop();
          }
          // Any earlier unresolved letter slots before this explicit character are resolved cleanly
          if (this.clusterBuffer.length > 0) {
            this.resolvePendingClusterBuffer();
          }
          this.text += opt.payload;
          this.activeCluster = null;
        }
        return 'continue';
      case 'backspace':
        if (this.activeCluster) {
          if (KEY_CLUSTERS.some((k) => k.id === this.activeCluster?.id) && this.clusterBuffer.length > 0) {
            this.clusterBuffer.pop();
          }
          this.activeCluster = null;
        } else if (this.clusterBuffer.length > 0) {
          this.clusterBuffer.pop();
        } else if (this.text.length > 0) {
          this.text = this.text.slice(0, -1);
        }
        return 'continue';
      case 'space':
        this.activeCluster = null;
        this.resolvePendingClusterBuffer();
        if (!this.text.endsWith(' ')) this.text += ' ';
        return 'continue';
      case 'submit':
        this.activeCluster = null;
        this.resolvePendingClusterBuffer();
        return 'submit';
    }
  }
}
