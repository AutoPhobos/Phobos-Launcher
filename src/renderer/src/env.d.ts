declare module '*.css'
declare module '@fontsource/*'
declare module '@fontsource-variable/*'
declare module '*?inline' {
  const url: string
  export default url
}
