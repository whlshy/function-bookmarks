import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const AT = String.raw`(?<![A-Za-z0-9_@])@`;
const QUOTED_NAME = String.raw`(?<q>['"])(?<name>[^'"\r\n]+)\k<q>`;

const rules: DetectionRule[] = [
  {
    id: 'blade-section-inline',
    label: "@section('名稱', …)",
    languages: ['blade'],
    pattern: String.raw`${AT}section[ \t]*\([ \t]*${QUOTED_NAME}[ \t]*,`,
    kind: 'block',
    body: 'line',
  },
  {
    id: 'blade-section',
    label: "@section('名稱') … @endsection／@show／@stop",
    languages: ['blade'],
    pattern: String.raw`${AT}section[ \t]*\([ \t]*${QUOTED_NAME}[ \t]*\)`,
    end: String.raw`${AT}(?:endsection|show|stop|overwrite|append)\b`,
    kind: 'block',
    body: 'pair',
  },
  {
    id: 'blade-push',
    label: "@push('名稱') … @endpush",
    languages: ['blade'],
    pattern: String.raw`${AT}push[ \t]*\([ \t]*${QUOTED_NAME}[ \t]*\)`,
    end: String.raw`${AT}endpush\b`,
    kind: 'block',
    body: 'pair',
  },
  {
    id: 'blade-prepend',
    label: "@prepend('名稱') … @endprepend",
    languages: ['blade'],
    pattern: String.raw`${AT}prepend[ \t]*\([ \t]*${QUOTED_NAME}[ \t]*\)`,
    end: String.raw`${AT}endprepend\b`,
    kind: 'block',
    body: 'pair',
  },
  {
    id: 'blade-yield',
    label: "@yield('名稱')",
    languages: ['blade'],
    pattern: String.raw`${AT}yield[ \t]*\([ \t]*${QUOTED_NAME}`,
    kind: 'block',
    body: 'line',
  },
  {
    id: 'blade-component',
    label: "@component('名稱') … @endcomponent",
    languages: ['blade'],
    pattern: String.raw`${AT}component[ \t]*\([ \t]*${QUOTED_NAME}`,
    end: String.raw`${AT}endcomponent\b`,
    kind: 'partial',
    body: 'pair',
  },
  {
    id: 'blade-include',
    label: "@include('名稱')",
    languages: ['blade'],
    pattern: String.raw`${AT}include(?:If)?[ \t]*\([ \t]*(?<q>['"])(?<name>(?<target>[^'"\r\n]+))\k<q>`,
    kind: 'reference',
    body: 'line',
  },
];

export const blade: LanguageDef = {
  syntax: { blade: 'blade' },
  extensions: { '.blade.php': 'blade' },
  projectExtensions: ['blade.php'],
  patternsAsWritten: true,
  rules,
};
