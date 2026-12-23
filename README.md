# SeemsFine

**Vibe-coded. Suspiciously well engineered.**

An agent-first framework for building web applications.

All the things you forgot to ask your agent for.

---

## You have an idea.

You've opened your favourite AI coding tool, described your app and, twelve minutes later, you have something that looks remarkably like a working product.

Lovely.

How are passwords stored? When do sessions expire? Can one customer access another customer's data? What happens when the database goes away?

Did you remember CSRF protection?

Does your agent remember CSRF protection?

**SeemsFine does.**

## What's in the box?

The decidedly unglamorous things that make good applications good.

| Feature | What you get |
|---|---|
| **Users** | User management and authentication. |
| **Sessions** | Session management, expiration and revocation. |
| **Databases** | Database connectivity and persistence. |
| **Data models** | Define and work with your application's data. |
| **Web** | Routing, requests, responses and middleware. |
| **Security** | Password hashing, CSRF protection and secure defaults. |
| **Errors** | Consistent error handling across your application. |
| **Logging** | Find out what happened when something inevitably happens. |
| **Deployment modes** | Solo for single-tenant applications. Multi for multi-tenant applications. |

You bring the interesting bits.

## Built for agents

Most frameworks were designed with a human sitting in front of a keyboard.

Increasingly, that human is sitting in front of a keyboard explaining what they'd like for lunch while an agent builds a subscription management platform.

SeemsFine takes that into account.

SeemsFine is designed around

- Predictable project structure.
- Consistent APIs and conventions.
- Sensible defaults.
- Explicit configuration.
- Documentation that agents can understand.
- Fewer opportunities to reinvent something badly.

Your agent should spend its context window understanding your application.

SeemsFine already handles sessions.

## A perfectly reasonable way to build an app

Imagine starting with this.

> Build me a booking application for independent hairdressers using SeemsFine.
>
> Salons should be able to manage their staff, services, availability and bookings. Customers should be able to book appointments online.

That's a much more interesting prompt than the forty-seven paragraphs of infrastructure decisions that usually follow it.

## Design principles

### Good practices should come as standard.

You shouldn't need to be a security engineer to know that passwords need hashing. You shouldn't need to know that passwords need hashing to have them hashed correctly, either.

### Have opinions.

There are plenty of excellent ways to build an application. SeemsFine picks a few.

### Keep things understandable.

The code your agent writes today is the code someone has to understand tomorrow.

It might even be you.

### Make the easy thing the right thing.

Especially when the person making the decision is a language model with three hundred tokens left.

## Contributing

Start with [Contributing to SeemsFine](CONTRIBUTING.md) for how to propose, build, test and review a change. The [coding standards](CODING_STANDARDS.md) cover SeemsFine's conventions.

## Is it production-ready?

Still in development.

The name is not a service-level agreement.

---

<div align="center">

**SeemsFine**

*Considerably more thought went into this than the name suggests.*

</div>
