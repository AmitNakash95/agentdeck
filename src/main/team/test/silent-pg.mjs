// A `pg` whose database takes the connection and never answers, for a server that is still starting.
export default {
  Pool: class {
    on() {}
    connect() {
      process.stdout.write('asked')
      setInterval(() => {}, 1000)
      return new Promise(() => {})
    }
  }
}
